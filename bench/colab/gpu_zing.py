"""Isolated GPU runner for Apache-2.0 seedleap/zing-0.5 (executed inside Zing venv).

Loads `seedleap/zing-0.5` ONCE with `--local-attn-size 33 --sink-size 5` (32 GB 5090 sliding window),
runs all Zing cells in `eval-matrix.json` using the exact 385-frame (1+4N, 16s @ 24fps) action+text
control schedule, measures real per-cell wall time, FPS, peak VRAM, and runs OpenCV 5-Gate scoring.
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


def generate_with_ttff_probe(
    processor: Any,
    pipeline: Any,
    sample: dict[str, Any],
    *,
    sync_fn: Any | None = None,
) -> tuple[Any, float, float | None, float | None, str]:
    """Run Zing request processing + generation while measuring real first-block wall-clock TTFF.

    Returns `(video, gen_seconds, ttff_ms, first_block_latent_ms, ttff_measurement)`.
    Never fabricates TTFF from steady-state amortized block latency: if the pipeline decodes
    incrementally on the first block, measures wall-clock latency from `t0` to first decoded
    block emission; if batch generation runs `_model_flow` then a single full-sequence VAE
    decode, measures `first_block_latent_ms` + isolated first-block VAE decode latency (without
    penalizing `gen_seconds`); otherwise returns `ttff_ms = None`.
    """
    if sync_fn is None:
        try:
            import torch

            sync_fn = torch.cuda.synchronize if torch.cuda.is_available() else (lambda: None)
        except Exception:
            sync_fn = lambda: None

    orig_model_flow = getattr(pipeline, "_model_flow", None)
    vae = getattr(pipeline, "vae", None)
    orig_vae_decode = getattr(vae, "decode", None) if vae is not None else None

    t0 = time.perf_counter()
    first_block_latent_ms: float | None = None
    first_block_latents: int = 1
    ttff_ms: float | None = None
    ttff_measurement = "unavailable_batch_mode"
    probe_overhead_s = 0.0
    decode_calls = 0

    def _infer_latent_count(arg: Any) -> int:
        shape = getattr(arg, "shape", None)
        if shape is not None and len(shape) >= 2:
            return max(1, int(shape[1]))
        return 1

    def _is_final_flow_call(args_tuple: tuple[Any, ...], kwargs_dict: dict[str, Any]) -> bool:
        mode = kwargs_dict.get("mode")
        if mode is None and len(args_tuple) >= 5:
            mode = args_tuple[4]
        return mode == "final"

    if callable(orig_model_flow):

        def _wrapped_model_flow(*f_args: Any, **f_kwargs: Any) -> Any:
            nonlocal first_block_latent_ms, first_block_latents
            res = orig_model_flow(*f_args, **f_kwargs)
            if first_block_latent_ms is None and _is_final_flow_call(f_args, f_kwargs):
                sync_fn()
                first_block_latent_ms = (time.perf_counter() - t0) * 1000.0
                if f_args:
                    first_block_latents = _infer_latent_count(f_args[0])
            return res

        pipeline._model_flow = _wrapped_model_flow

    if vae is not None and callable(orig_vae_decode):

        def _wrapped_vae_decode(latents: Any, *d_args: Any, **d_kwargs: Any) -> Any:
            nonlocal decode_calls, ttff_ms, ttff_measurement, probe_overhead_s
            decode_calls += 1
            total_latents = _infer_latent_count(latents)
            if decode_calls == 1:
                if total_latents <= first_block_latents:
                    res = orig_vae_decode(latents, *d_args, **d_kwargs)
                    sync_fn()
                    ttff_ms = round((time.perf_counter() - t0) * 1000.0, 1)
                    ttff_measurement = "wall_clock_first_decoded_block"
                    return res
                if first_block_latent_ms is not None:
                    inner_vae = getattr(vae, "model", vae)
                    probe_t0 = time.perf_counter()
                    try:
                        first_slice = latents[:, :first_block_latents]
                        probe_out = orig_vae_decode(first_slice, *d_args, **d_kwargs)
                        sync_fn()
                        first_decode_ms = (time.perf_counter() - probe_t0) * 1000.0
                        del probe_out
                        if hasattr(inner_vae, "clear_cache"):
                            inner_vae.clear_cache()
                        ttff_ms = round(first_block_latent_ms + first_decode_ms, 1)
                        ttff_measurement = "wall_clock_first_block_latent_plus_decode"
                    except Exception:
                        if hasattr(inner_vae, "clear_cache"):
                            try:
                                inner_vae.clear_cache()
                            except Exception:
                                pass
                    finally:
                        probe_overhead_s += time.perf_counter() - probe_t0
            return orig_vae_decode(latents, *d_args, **d_kwargs)

        vae.decode = _wrapped_vae_decode

    try:
        request = processor.process(sample)
        video = pipeline.generate(request)
        sync_fn()
    finally:
        if callable(orig_model_flow):
            pipeline._model_flow = orig_model_flow
        if vae is not None and callable(orig_vae_decode):
            vae.decode = orig_vae_decode

    gen_s = max(0.0, (time.perf_counter() - t0) - probe_overhead_s)
    rounded_latent_ms = round(first_block_latent_ms, 1) if first_block_latent_ms is not None else None
    return video, gen_s, ttff_ms, rounded_latent_ms, ttff_measurement


def build_zing_actions_384() -> list[list[int]]:
    """Build exact 384-step [w,a,s,d,i,j,k,l] action array matching processor.py:
    - T2V (ref=0, output_frames=385): expected = output_frames - 1 = 384
    - TI2V (ref=1, output_frames=384): expected = output_frames = 384
    """
    actions: list[list[int]] = []
    for f in range(384):
        sec = f / 24.0
        vec = [0, 0, 0, 0, 0, 0, 0, 0]
        if 0.0 <= sec < 4.0:
            vec[0] = 1  # w (forward)
        elif 4.0 <= sec < 6.0:
            vec[5] = 1  # j (look left)
        elif 6.0 <= sec < 8.0:
            vec[7] = 1  # l (look right return)
        elif 8.0 <= sec < 12.0:
            vec[2] = 1  # s (backward)
        # 12.0-16.0: idle
        actions.append(vec)
    return actions


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--zing-repo", required=True)
    parser.add_argument("--model-dir", default="")
    parser.add_argument("--matrix", required=True)
    parser.add_argument("--artifacts-dir", required=True)
    parser.add_argument("--progress-dir", required=True)
    parser.add_argument("--chapel-anchor", default="")
    parser.add_argument("--local-attn-size", type=int, default=33)
    parser.add_argument("--sink-size", type=int, default=5)
    parser.add_argument("--setup-seconds", type=float, default=0.0)
    parser.add_argument("--memory-fraction", type=float, default=0.86)
    parser.add_argument("--precision", choices=["bf16", "fp8-sm120"], default="bf16")
    parser.add_argument("--chunked-vae", action="store_true")
    parser.add_argument("--zero-sync-attn", action="store_true")
    parser.add_argument("--fp8-ffn-only", action="store_true")
    parser.add_argument("--cell-filter", default="")
    parser.add_argument("--pilot-gate", action="store_true")
    parser.add_argument("--pilot-only", action="store_true")
    parser.add_argument("--pilot-max-vram-mib", type=float, default=28500.0)
    parser.add_argument("--pilot-max-temp-c", type=float, default=80.0)
    parser.add_argument("--pilot-allow-missing-telemetry", action="store_true")
    parser.add_argument("--soft-abort-file", default="")
    parser.add_argument("--bundle-keyframes-dir", default="")
    args = parser.parse_args()

    sys.path.insert(0, str(Path(args.zing_repo) / "src"))
    sys.path.insert(0, str(Path(__file__).resolve().parent))

    # Guard against diffusers==0.35.0 torchao_quantizer + xformers clash with inherited site-packages
    sys.modules["torchao"] = None  # type: ignore[assignment]
    sys.modules["xformers"] = None  # type: ignore[assignment]
    sys.modules["xformers.ops"] = None  # type: ignore[assignment]

    import torch

    if torch.cuda.is_available() and 0.0 < args.memory_fraction < 1.0:
        torch.cuda.set_per_process_memory_fraction(args.memory_fraction, 0)
        print(f"[gpu_zing] Applied per-process CUDA memory fraction: {args.memory_fraction:.2f}", flush=True)

    from metrics_cv import score_video_file
    from zing_v0_5.config import load_config, with_cache_window
    from zing_v0_5.io import write_media
    from zing_v0_5.pipeline import InferencePipeline
    from zing_v0_5.processor import MessageProcessor

    matrix = json.loads(Path(args.matrix).read_text(encoding="utf-8"))
    zing_cells = [c for c in matrix["cells"] if c["modelId"] == "zing-0.5"]
    if args.cell_filter:
        wanted = {s.strip() for s in args.cell_filter.split(",") if s.strip()}
        zing_cells = [c for c in zing_cells if c["cellId"] in wanted]
        if not zing_cells:
            raise ValueError(f"--cell-filter matched 0 Zing cells: {args.cell_filter}")
    artifacts_dir = Path(args.artifacts_dir)
    progress_dir = Path(args.progress_dir)
    seeds_dir = artifacts_dir / "seeds"
    strips_dir = artifacts_dir / "keyframes"
    videos_dir = artifacts_dir / "zing_videos"
    for d in (artifacts_dir, progress_dir, seeds_dir, strips_dir, videos_dir):
        d.mkdir(parents=True, exist_ok=True)

    cfg_path = Path(args.zing_repo) / "config" / "zing.yaml"
    config = load_config(cfg_path)
    config = with_cache_window(config, args.local_attn_size, args.sink_size)
    torch.set_grad_enabled(False)

    if args.model_dir and (Path(args.model_dir) / "generator" / "model.pt").exists():
        model_root = Path(args.model_dir)
    else:
        from huggingface_hub import snapshot_download

        try:
            model_root = Path(snapshot_download(repo_id="seedleap/zing-0.5", local_files_only=True))
        except Exception:
            model_root = Path(snapshot_download(repo_id="seedleap/zing-0.5"))

    pretrained_dir = str(model_root / "pretrained")
    checkpoint = str(model_root / "generator" / "model.pt")
    load_t0 = time.perf_counter()
    pipeline = InferencePipeline(config, pretrained_dir, checkpoint)
    optim_notes: list[str] = []
    if args.zero_sync_attn:
        from zing_optim import patch_zing_zero_sync_attention

        attn_info = patch_zing_zero_sync_attention(use_sage=True)
        optim_notes.append(f"zero_sync_attn(sage={attn_info['sageattn_enabled']})")
    if args.chunked_vae:
        from zing_optim import install_chunked_vae_decode

        install_chunked_vae_decode(pipeline, chunk_latents=16, overlap_latents=2)
        optim_notes.append("chunked_tiled_vae(chunk=16,overlap=2)")
    if args.precision == "fp8-sm120":
        from zing_optim import apply_sm120_fp8_linear

        fp8_info = apply_sm120_fp8_linear(pipeline.generator, ffn_only=args.fp8_ffn_only)
        optim_notes.append(f"fp8_sm120(converted={fp8_info['converted']},skipped={fp8_info['skipped']})")
    processor = MessageProcessor(config, pipeline.encode_reference)
    load_s = time.perf_counter() - load_t0
    print(
        f"[gpu_zing] Loaded Zing-0.5 in {load_s:.1f}s (local_attn={args.local_attn_size}, "
        f"sink={args.sink_size}, precision={args.precision}, optims={optim_notes or ['none']})",
        flush=True,
    )
    (progress_dir / "cell_000_phase1_zing_loaded.json").write_text(
        json.dumps({"phase": "zing-0.5", "status": "loaded", "load_seconds": round(load_s, 1)}) + "\n",
        encoding="utf-8",
    )

    actions_384 = build_zing_actions_384()
    out_records: list[dict[str, Any]] = []

    with torch.no_grad():
        for idx, cell in enumerate(zing_cells, start=1):
            if args.soft_abort_file and Path(args.soft_abort_file).exists():
                print(f"[gpu_zing] Soft-abort flag detected before cell {idx}; flushing {len(out_records)} cells.", flush=True)
                break
            cid = cell["cellId"]
            torch.manual_seed(0)
            torch.cuda.manual_seed_all(0)
            torch.cuda.reset_peak_memory_stats()

            use_anchor = bool(
                cell["roomId"] == "chapel-nave"
                and cell["artPresetId"] == "chiaroscuro-oil-impasto"
                and args.chapel_anchor
                and Path(args.chapel_anchor).exists()
            )
            # processor.py: total_pixel_frames = ref + output_frames must satisfy (total - 1) % 4 == 0
            output_frames = 384 if use_anchor else 385

            target_msg: dict[str, Any] = {
                "role": "target",
                "type": "video",
                "output": {"frames": output_frames, "height": 480, "width": 832},
                "controls": [
                    {
                        "type": "keyboard_direction_frame_interval",
                        "action_keys": ["w", "a", "s", "d", "i", "j", "k", "l"],
                        "actions": actions_384,
                    },
                    {
                        "type": "text_prompt_interval",
                        "segments": [
                            {"start": 1, "end": 193, "text": cell["compiledPrompt"]},
                            {
                                "start": 193,
                                "end": 385,
                                "text": f"{cell['compiledPrompt']} {cell['midStreamEvent']}.",
                            },
                        ],
                    },
                ],
            }
            if use_anchor:
                target_msg["uri"] = str(Path(args.chapel_anchor).resolve())
                target_msg["reference_frame_count"] = 1

            sample = {
                "schema_version": 2,
                "sample_id": cid,
                "messages": [
                    {"role": "user", "type": "text", "content": cell["compiledPrompt"]},
                    target_msg,
                ],
            }

            video, gen_s, ttff_ms, first_block_latent_ms, ttff_measurement = generate_with_ttff_probe(
                processor,
                pipeline,
                sample,
                sync_fn=torch.cuda.synchronize,
            )
            peak_vram_gib = round(torch.cuda.max_memory_allocated() / (1024**3), 2)
            live_vram_mib, live_temp_c = query_live_gpu_telemetry()

            frames_u8 = video[0].permute(0, 2, 3, 1).mul(255).clamp(0, 255).to(torch.uint8).cpu()
            del video
            mp4_path = Path(write_media(str(videos_dir), cid, frames_u8, config.inference.output_fps))
            del frames_u8
            gc.collect()
            torch.cuda.empty_cache()

            seed_png = seeds_dir / f"{cell['roomId']}__{cell['artPresetId']}.png"
            strip_jpg = strips_dir / f"{cid}.jpg"
            cv_metrics = score_video_file(mp4_path, fps_nominal=24.0, contact_strip_out=strip_jpg, frame0_out=seed_png)
            if args.bundle_keyframes_dir and strip_jpg.exists():
                bk = Path(args.bundle_keyframes_dir)
                bk.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(strip_jpg, bk / strip_jpg.name)

            effective_fps = round(cv_metrics["frames_evaluated"] / max(gen_s, 0.1), 2)
            mean_block_ms = round((gen_s / max(1.0, cv_metrics["frames_evaluated"] / 4.0)) * 1000.0, 1)
            rec = {
                "cellId": cid,
                "modelId": "zing-0.5",
                "roomId": cell["roomId"],
                "artPresetId": cell["artPresetId"],
                "metrics": {
                    **cv_metrics,
                    "generation_seconds": round(gen_s, 2),
                    "ttff_ms": ttff_ms,
                    "ttff_measurement": ttff_measurement,
                    "first_block_latent_ms": first_block_latent_ms,
                    "mean_block_ms": mean_block_ms,
                    "effective_fps": effective_fps,
                    "peak_vram_gib": peak_vram_gib,
                    "nvidia_smi_vram_mib": live_vram_mib,
                    "nvidia_smi_temp_c": live_temp_c,
                    "setup_seconds": round(args.setup_seconds, 2),
                    "model_load_seconds": round(load_s, 2),
                    "seeded_from_anchor": "uri" in target_msg,
                },
            }
            out_records.append(rec)
            (artifacts_dir / f"{cid}.json").write_text(json.dumps(rec, indent=2) + "\n", encoding="utf-8")
            (artifacts_dir / "zing_results.json").write_text(json.dumps(out_records, indent=2) + "\n", encoding="utf-8")
            (progress_dir / f"cell_zing_{idx:02d}_{cid}.json").write_text(
                json.dumps({"model": "zing-0.5", "index": idx, "total": len(zing_cells), "cellId": cid, "fps": effective_fps, "ttff_ms": ttff_ms, "vram_gib": peak_vram_gib, "nvidia_smi_vram_mib": live_vram_mib, "temp_c": live_temp_c}) + "\n",
                encoding="utf-8",
            )
            ttff_str = f"{ttff_ms:.0f}ms" if ttff_ms is not None else "n/a"
            print(
                f"[gpu_zing] {idx}/{len(zing_cells)} {cid}: {effective_fps:.2f} fps, ttff={ttff_str}, "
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
                    "model": "zing-0.5",
                    "cellId": cid,
                    "peak_vram_gib": peak_vram_gib,
                    "nvidia_smi_vram_mib": live_vram_mib,
                    "nvidia_smi_temp_c": live_temp_c,
                    "telemetry_available": bool(live_vram_mib >= 0.0 and live_temp_c >= 0.0),
                    "passed": pilot_ok,
                }
                (artifacts_dir / "pilot_zing.json").write_text(json.dumps(pilot_info, indent=2) + "\n", encoding="utf-8")
                print(f"[gpu_zing] PILOT GATE cell 1: {json.dumps(pilot_info)}", flush=True)
                if not pilot_ok:
                    raise RuntimeError(f"Zing pilot gate failed: {pilot_info}")
                if args.pilot_only:
                    break

    (artifacts_dir / "zing_results.json").write_text(json.dumps(out_records, indent=2) + "\n", encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
