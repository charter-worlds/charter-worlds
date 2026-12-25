"""Isolated GPU runner for Apache-2.0 acvlab/ABot-World-0-5-5B-Iris (executed inside Iris venv).

Loads Iris-5B ONCE in native BF16 on A100 SM80 (or FP8 on Blackwell SM120), seeds each
(room, artPreset) cell with the identical Frame-0 plate generated in Phase 1 (plus real
chapel-nave anchor JPEG), executes the 16-second action schedule (16 blocks x 12 frames = 192 frames @ 12fps),
and computes identical OpenCV 5-Gate rubric metrics + keyframe audit strips.
"""

from __future__ import annotations

import argparse
import gc
import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path
from typing import Any

os.environ.setdefault("PYTORCH_CUDA_ALLOC_CONF", "expandable_segments:True")


def query_live_gpu_telemetry() -> tuple[float, float]:
    """Return (vram_used_mib, gpu_temp_c) from nvidia-smi, or (-1, -1) if unavailable."""
    try:
        proc = subprocess.run(
            ["nvidia-smi", "--query-gpu=memory.used,temperature.gpu", "--format=csv,noheader,nounits"],
            capture_output=True,
            text=True,
            timeout=5,
        )
        if proc.returncode == 0 and proc.stdout.strip():
            parts = [p.strip() for p in proc.stdout.strip().splitlines()[0].split(",")]
            return float(parts[0]), float(parts[1])
    except Exception:
        pass
    return -1.0, -1.0


def evaluate_pilot_gate(
    live_vram_mib: float,
    live_temp_c: float,
    max_vram_mib: float,
    max_temp_c: float,
    *,
    allow_missing_telemetry: bool = False,
) -> bool:
    """Fail-closed pilot safety gate requiring valid non-negative nvidia-smi telemetry."""
    vram_valid = live_vram_mib >= 0.0
    temp_valid = live_temp_c >= 0.0
    if not (vram_valid and temp_valid) and not allow_missing_telemetry:
        return False
    vram_ok = (not vram_valid) or (live_vram_mib <= max_vram_mib)
    temp_ok = (not temp_valid) or (live_temp_c < max_temp_c)
    return bool(vram_ok and temp_ok)


def build_iris_block_actions(num_blocks: int = 16) -> list[dict[str, bool]]:
    """16 blocks @ 12 frames/block (12 fps = 16.0 s) matching [W 0-4s, J 4-6s, L 6-8s, S 8-12s, idle 12-16s]."""
    out: list[dict[str, bool]] = []
    for b in range(num_blocks):
        sec = b  # 1 block = 12 frames = 1.0 s @ 12 fps
        keys = {k: False for k in "WASDIJKL"}
        if 0 <= sec < 4:
            keys["W"] = True
        elif 4 <= sec < 6:
            keys["J"] = True
        elif 6 <= sec < 8:
            keys["L"] = True
        elif 8 <= sec < 12:
            keys["S"] = True
        out.append(keys)
    return out


def _resolve_iris_ckpt_dir(iris_root: Path, model_dir: str = "") -> Path:
    """Resolve ABot-World-0-5-5B-Iris checkpoint dir without duplicating 26 GiB weights."""
    if model_dir:
        candidate = Path(model_dir).resolve()
        if (candidate / "config.json").exists():
            return candidate
    local_ckpt = iris_root / "checkpoints" / "ABot-World-0-5-5B-Iris"
    if (local_ckpt / "config.json").exists():
        return local_ckpt
    from huggingface_hub import snapshot_download

    try:
        snap = snapshot_download(repo_id="acvlab/ABot-World-0-5-5B-Iris", local_files_only=True)
    except Exception:
        snap = snapshot_download(repo_id="acvlab/ABot-World-0-5-5B-Iris")
    return Path(snap).resolve()


def _rewrite_config_ckpt_paths(config: Any, ckpt_dir: Path) -> None:
    """Point relative checkpoints/ABot-World-0-5-5B-Iris paths to resolved snapshot dir."""
    ckpt_str = str(ckpt_dir)
    if getattr(config, "model_kwargs", None) is not None:
        config.model_kwargs.model_name = ckpt_str
    if getattr(config, "text_encoder_kwargs", None) is not None:
        config.text_encoder_kwargs.tokenizer_path = str(ckpt_dir / "google" / "umt5-xxl")
        config.text_encoder_kwargs.encoder_pth_path = str(ckpt_dir / "models_t5_umt5-xxl-enc-bf16.pth")
    if getattr(config, "vae_kwargs", None) is not None:
        config.vae_kwargs.pretrained_path = str(ckpt_dir / "Wan2.2_VAE.pth")
    if hasattr(config, "fantasydecoder_checkpoint") or getattr(config, "vae_type", "") == "fantasydecoder":
        config.fantasydecoder_checkpoint = str(ckpt_dir / "FantasyDecoder" / "model.pt")
    config.taew2_2_checkpoint = str(ckpt_dir / "taew2_2.pth")
    config.lightvae_encoder_checkpoint = str(ckpt_dir / "Wan2.2_VAE.pth")


def load_streaming_model_low_ram(
    cfg_path: Path | None,
    iris_root: Path,
    model_dir: str = "",
) -> tuple[Any, Any, Any]:
    """Staged low-CPU-RAM Iris-5B loader (<72% host RAM on 64 GB workstations):
    1) Generator first in bfloat16 -> immediately move to cuda:0 + free CPU RAM.
    2) Text encoder second via meta-init + torch.load(..., mmap=True) + assign=True + DynamicSwapInstaller.
    3) VAE + encoder third in bfloat16 -> cuda:0 for decoder.
    """
    import torch
    from abot_world.iris.config import load_iris_config
    from abot_world.iris.pipeline.causal_inference import CausalInferencePipeline
    from abot_world.iris.utils.memory import DynamicSwapInstaller
    from abot_world.iris.utils.misc import set_seed
    from abot_world.iris.utils.runtime_memory import validate_quantization_device
    from abot_world.iris.utils.wan_wrapper import (
        WanDiffusionWrapper,
        WanTextEncoder,
        create_vae_from_config,
        model_kwargs_with_relative_rope,
    )
    from abot_world.iris.wan.modules.helios_kernels import (
        replace_all_norms_with_flash_norms,
        replace_rope_with_flash_rope,
    )
    from abot_world.iris.wan.modules.t5 import umt5_xxl
    from abot_world.iris.wan.modules.tokenizers import HuggingfaceTokenizer

    config = load_iris_config(cfg_path)
    ckpt_dir = _resolve_iris_ckpt_dir(iris_root, model_dir)
    _rewrite_config_ckpt_paths(config, ckpt_dir)
    print(f"[gpu_iris] Resolved Iris checkpoints: {ckpt_dir}", flush=True)

    device = torch.device("cuda:0" if torch.cuda.is_available() else "cpu")
    validate_quantization_device(config, device)
    set_seed(int(config.get("seed", 42)))

    checkpoint = config.get("inference_checkpoint")
    if checkpoint:
        config.model_kwargs.inference_checkpoint = checkpoint
        config.model_kwargs.inference_use_ema = bool(config.get("inference_use_ema", False))

    # Stage (a): Generator FIRST in bfloat16 -> immediate GPU move
    prev_dtype = torch.get_default_dtype()
    torch.set_default_dtype(torch.bfloat16)
    try:
        model_kwargs = model_kwargs_with_relative_rope(config)
        model_kwargs["local_attn_size"] = model_kwargs.get(
            "local_attn_size", getattr(config, "local_attn_size", -1)
        )
        if not checkpoint:
            model_kwargs.setdefault("torch_dtype", torch.bfloat16)
            model_kwargs.setdefault("low_cpu_mem_usage", True)
        generator = WanDiffusionWrapper(
            **model_kwargs,
            is_causal=True,
            model_type=config.model_type,
        )
        generator.to(device=device, dtype=torch.bfloat16)
        replace_all_norms_with_flash_norms(generator.model)
        replace_rope_with_flash_rope()
        if config.get("use_fp8_gemm", False):
            from abot_world.iris.quantizer import apply_fp8_quantization

            apply_fp8_quantization(
                generator.model,
                quant_type=config.get("quant_type", "fp8-per-token"),
            )
    finally:
        torch.set_default_dtype(prev_dtype)
    gc.collect()
    if torch.cuda.is_available():
        torch.cuda.empty_cache()
    print("[gpu_iris] Stage (a) Generator loaded onto GPU in bfloat16", flush=True)

    # Stage (b): Text Encoder SECOND via meta-init + mmap=True + assign=True (zero duplicate dicts)
    t5_model = (
        umt5_xxl(
            encoder_only=True,
            return_tokenizer=False,
            dtype=torch.bfloat16,
            device=torch.device("meta"),
        )
        .eval()
        .requires_grad_(False)
    )
    enc_pth = str(config.text_encoder_kwargs.encoder_pth_path)
    t5_sd = torch.load(enc_pth, map_location="cpu", mmap=True, weights_only=True)
    t5_model.load_state_dict(t5_sd, assign=True)
    del t5_sd
    gc.collect()

    text_encoder = WanTextEncoder.__new__(WanTextEncoder)
    torch.nn.Module.__init__(text_encoder)
    text_encoder.text_encoder = t5_model
    text_encoder.tokenizer = HuggingfaceTokenizer(
        name=str(config.text_encoder_kwargs.tokenizer_path),
        seq_len=512,
        clean="whitespace",
    )
    DynamicSwapInstaller.install_model(text_encoder, device=device)
    print("[gpu_iris] Stage (b) TextEncoder (uMT5-XXL) mmap-loaded on CPU with DynamicSwap", flush=True)

    # Stage (c): VAE THIRD in bfloat16 on GPU
    prev_dtype = torch.get_default_dtype()
    torch.set_default_dtype(torch.bfloat16)
    try:
        vae = create_vae_from_config(config)
        if vae is not None:
            vae.to(device=device, dtype=torch.bfloat16)
        pipeline = CausalInferencePipeline(
            config,
            device=device,
            generator=generator,
            text_encoder=text_encoder,
            vae=vae,
        )
        if getattr(pipeline, "encoder", None) is not None:
            pipeline.encoder.to(dtype=torch.bfloat16)
        if pipeline.vae is not None:
            pipeline.vae.to(device=device, dtype=torch.bfloat16)
    finally:
        torch.set_default_dtype(prev_dtype)
    pipeline.eval().requires_grad_(False)
    from abot_world.iris.utils.inference_text import InferenceText
    from abot_world.iris.utils.runtime_memory import prepare_cpu_encoder

    # Keep uMT5-XXL encoding on CPU so it never spikes GPU VRAM past 28.5 GiB alongside Generator+KV cache
    prepare_cpu_encoder(pipeline.text_encoder)
    pipeline._inference_text = InferenceText(pipeline.text_encoder, torch.device("cpu"))
    gc.collect()
    if torch.cuda.is_available():
        torch.cuda.empty_cache()
    print("[gpu_iris] Stage (c) VAE + CausalInferencePipeline ready", flush=True)
    return pipeline, config, device


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--iris-repo", required=True)
    parser.add_argument("--model-dir", default="")
    parser.add_argument("--matrix", required=True)
    parser.add_argument("--artifacts-dir", required=True)
    parser.add_argument("--progress-dir", required=True)
    parser.add_argument("--chapel-anchor", default="")
    parser.add_argument("--setup-seconds", type=float, default=0.0)
    parser.add_argument("--memory-fraction", type=float, default=0.86)
    parser.add_argument("--pilot-gate", action="store_true")
    parser.add_argument("--pilot-only", action="store_true")
    parser.add_argument("--pilot-max-vram-mib", type=float, default=28500.0)
    parser.add_argument("--pilot-max-temp-c", type=float, default=80.0)
    parser.add_argument("--pilot-allow-missing-telemetry", action="store_true")
    parser.add_argument("--soft-abort-file", default="")
    parser.add_argument("--bundle-keyframes-dir", default="")
    args = parser.parse_args()

    # Resolve all caller-relative CLI paths BEFORE os.chdir(iris_root)
    iris_root = Path(args.iris_repo).resolve()
    model_dir_resolved = str(Path(args.model_dir).resolve()) if args.model_dir else ""
    matrix_path = Path(args.matrix).resolve()
    artifacts_dir = Path(args.artifacts_dir).resolve()
    progress_dir = Path(args.progress_dir).resolve()
    chapel_anchor_path = Path(args.chapel_anchor).resolve() if args.chapel_anchor else None
    soft_abort_path = Path(args.soft_abort_file).resolve() if args.soft_abort_file else None
    bundle_keyframes_dir = Path(args.bundle_keyframes_dir).resolve() if args.bundle_keyframes_dir else None

    os.chdir(iris_root)
    os.environ["PROJECT_ROOT"] = str(iris_root)
    sys.path.insert(0, str(iris_root))
    sys.path.insert(0, str(Path(__file__).resolve().parent))

    import imageio
    import torch

    if torch.cuda.is_available() and 0.0 < args.memory_fraction < 1.0:
        torch.cuda.set_per_process_memory_fraction(args.memory_fraction, 0)
        print(f"[gpu_iris] Applied per-process CUDA memory fraction: {args.memory_fraction:.2f}", flush=True)
    from abot_world.iris.config import DEFAULT_STREAM_CONFIG, VIDEO_FPS
    from abot_world.iris.utils.misc import set_seed
    from metrics_cv import score_video_file

    matrix = json.loads(matrix_path.read_text(encoding="utf-8"))
    iris_cells = [c for c in matrix["cells"] if c["modelId"] == "abot-world-0.5-iris-5b"]
    seeds_dir = artifacts_dir / "seeds"
    strips_dir = artifacts_dir / "keyframes"
    videos_dir = artifacts_dir / "iris_videos"
    ref_tmp_dir = artifacts_dir / "iris_refs"
    for d in (artifacts_dir, progress_dir, seeds_dir, strips_dir, videos_dir, ref_tmp_dir):
        d.mkdir(parents=True, exist_ok=True)

    load_t0 = time.perf_counter()
    # Use FantasyDecoder overlay if present; falls back cleanly to default taew2_2
    cfg_path = DEFAULT_STREAM_CONFIG if DEFAULT_STREAM_CONFIG.exists() else None
    pipeline, config, device = load_streaming_model_low_ram(cfg_path, iris_root, model_dir_resolved)
    load_s = time.perf_counter() - load_t0
    fpb = int(config.num_frame_per_block)
    _, _, channels, latent_h, latent_w = config.image_or_video_shape
    height, width = latent_h * 16, latent_w * 16
    print(f"[gpu_iris] Loaded Iris-5B in {load_s:.1f}s (fpb={fpb}, {width}x{height})", flush=True)
    (progress_dir / "cell_000_phase2_iris_loaded.json").write_text(
        json.dumps({"phase": "abot-world-0.5-iris-5b", "status": "loaded", "load_seconds": round(load_s, 1)}) + "\n",
        encoding="utf-8",
    )

    block_actions = build_iris_block_actions(16)
    out_records: list[dict[str, Any]] = []

    with torch.inference_mode():
        for idx, cell in enumerate(iris_cells, start=1):
            if soft_abort_path is not None and soft_abort_path.exists():
                print(f"[gpu_iris] Soft-abort flag detected before cell {idx}; flushing {len(out_records)} cells.", flush=True)
                break
            cid = cell["cellId"]
            # Prefer Zing Frame-0 plate for matched seed parity; fallback to real chapel-nave anchor
            seed_img = seeds_dir / f"{cell['roomId']}__{cell['artPresetId']}.png"
            if not seed_img.exists() and chapel_anchor_path is not None and chapel_anchor_path.exists():
                seed_img = chapel_anchor_path
            if not seed_img.exists():
                raise FileNotFoundError(f"Missing seed first-frame image for {cid}: {seed_img}")

            cell_ref_dir = ref_tmp_dir / cid
            cell_ref_dir.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(seed_img, cell_ref_dir / "front.png")

            set_seed(42)
            torch.cuda.reset_peak_memory_stats()
            t0 = time.perf_counter()
            ttff_ms = -1.0

            pipeline.reset_stream(1, torch.bfloat16, device)
            pipeline.set_condition_text(cell["compiledPrompt"], "")
            pipeline.set_ref_latent_mask_from_exists_paths(str(cell_ref_dir), device)
            pipeline.set_first_frame_latent(str(seed_img), height, width, device)

            mp4_path = videos_dir / f"{cid}.mp4"
            frames_written = 0
            noise = torch.randn([1, fpb, channels, latent_h, latent_w], device=device, dtype=torch.bfloat16)

            with imageio.get_writer(
                str(mp4_path),
                fps=VIDEO_FPS,
                codec="libx264",
                quality=None,
                ffmpeg_params=["-crf", "22", "-preset", "fast", "-pix_fmt", "yuv420p"],
            ) as writer:
                for b_idx, act in enumerate(block_actions):
                    if b_idx == 8:
                        # Test Gate 4 mid-stream local prompt update at t=8s
                        pipeline.set_condition_text(cell["compiledPrompt"], cell["midStreamEvent"])
                    if b_idx > 0:
                        pipeline.set_first_frame_latent(None, height, width, device)
                    pipeline.set_act(act, height=height, width=width, num_frames=fpb, device=device)
                    latent = pipeline.generate_next_block(noise)
                    noise = torch.randn_like(noise)
                    frames_written += pipeline.decode_block_and_write(latent, writer)
                    if ttff_ms < 0:
                        torch.cuda.synchronize()
                        ttff_ms = round((time.perf_counter() - t0) * 1000.0, 1)
                frames_written += pipeline.decode_block_and_write(None, writer, final=True)

            torch.cuda.synchronize()
            gen_s = time.perf_counter() - t0
            peak_vram_gib = round(torch.cuda.max_memory_allocated() / (1024**3), 2)
            live_vram_mib, live_temp_c = query_live_gpu_telemetry()
            if hasattr(pipeline, "vae") and hasattr(pipeline.vae, "model") and hasattr(pipeline.vae.model, "clear_cache"):
                pipeline.vae.model.clear_cache()
            del noise
            gc.collect()
            torch.cuda.empty_cache()

            strip_jpg = strips_dir / f"{cid}.jpg"
            cv_metrics = score_video_file(mp4_path, fps_nominal=float(VIDEO_FPS), contact_strip_out=strip_jpg)
            if bundle_keyframes_dir is not None and strip_jpg.exists():
                bundle_keyframes_dir.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(strip_jpg, bundle_keyframes_dir / strip_jpg.name)
            effective_fps = round(cv_metrics["frames_evaluated"] / max(gen_s, 0.1), 2)

            rec = {
                "cellId": cid,
                "modelId": "abot-world-0.5-iris-5b",
                "roomId": cell["roomId"],
                "artPresetId": cell["artPresetId"],
                "metrics": {
                    **cv_metrics,
                    "generation_seconds": round(gen_s, 2),
                    "ttff_ms": ttff_ms,
                    "effective_fps": effective_fps,
                    "peak_vram_gib": peak_vram_gib,
                    "nvidia_smi_vram_mib": live_vram_mib,
                    "nvidia_smi_temp_c": live_temp_c,
                    "setup_seconds": round(args.setup_seconds, 2),
                    "model_load_seconds": round(load_s, 2),
                    "seed_image": str(seed_img.name),
                },
            }
            out_records.append(rec)
            (artifacts_dir / f"{cid}.json").write_text(json.dumps(rec, indent=2) + "\n", encoding="utf-8")
            (artifacts_dir / "iris_results.json").write_text(json.dumps(out_records, indent=2) + "\n", encoding="utf-8")
            (progress_dir / f"cell_iris_{idx:02d}_{cid}.json").write_text(
                json.dumps({"model": "abot-world-0.5-iris-5b", "index": idx, "total": len(iris_cells), "cellId": cid, "fps": effective_fps, "vram_gib": peak_vram_gib, "nvidia_smi_vram_mib": live_vram_mib, "temp_c": live_temp_c}) + "\n",
                encoding="utf-8",
            )
            print(
                f"[gpu_iris] {idx}/{len(iris_cells)} {cid}: {effective_fps:.2f} fps, ttff={ttff_ms:.0f}ms, "
                f"vram={peak_vram_gib:.2f} GiB (smi={live_vram_mib:.0f} MiB, temp={live_temp_c:.1f}C), "
                f"cos={cv_metrics['return_gaze_cosine']:.4f}, "
                f"dirs={cv_metrics['action_directions_verified']}/4, sharp={cv_metrics['sharpness_retention_ratio']:.3f}",
                flush=True,
            )

            if idx == 1 and (args.pilot_gate or args.pilot_only):
                pilot_ok = evaluate_pilot_gate(
                    live_vram_mib,
                    live_temp_c,
                    args.pilot_max_vram_mib,
                    args.pilot_max_temp_c,
                    allow_missing_telemetry=args.pilot_allow_missing_telemetry,
                )
                pilot_info = {
                    "model": "abot-world-0.5-iris-5b",
                    "cellId": cid,
                    "peak_vram_gib": peak_vram_gib,
                    "nvidia_smi_vram_mib": live_vram_mib,
                    "nvidia_smi_temp_c": live_temp_c,
                    "telemetry_available": bool(live_vram_mib >= 0.0 and live_temp_c >= 0.0),
                    "passed": pilot_ok,
                }
                (artifacts_dir / "pilot_iris.json").write_text(json.dumps(pilot_info, indent=2) + "\n", encoding="utf-8")
                print(f"[gpu_iris] PILOT GATE cell 1: {json.dumps(pilot_info)}", flush=True)
                if not pilot_ok:
                    raise RuntimeError(f"Iris pilot gate failed: {pilot_info}")
                if args.pilot_only:
                    break

    (artifacts_dir / "iris_results.json").write_text(json.dumps(out_records, indent=2) + "\n", encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
