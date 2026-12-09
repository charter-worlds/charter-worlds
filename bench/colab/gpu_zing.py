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

            t0 = time.perf_counter()
            request = processor.process(sample)
            video = pipeline.generate(request)
            torch.cuda.synchronize()
            gen_s = time.perf_counter() - t0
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
            rec = {
                "cellId": cid,
                "modelId": "zing-0.5",
                "roomId": cell["roomId"],
                "artPresetId": cell["artPresetId"],
                "metrics": {
                    **cv_metrics,
                    "generation_seconds": round(gen_s, 2),
                    "ttff_ms": round((gen_s / max(1, cv_metrics["frames_evaluated"] / 4)) * 1000.0, 1),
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
                json.dumps({"model": "zing-0.5", "index": idx, "total": len(zing_cells), "cellId": cid, "fps": effective_fps, "vram_gib": peak_vram_gib, "nvidia_smi_vram_mib": live_vram_mib, "temp_c": live_temp_c}) + "\n",
                encoding="utf-8",
            )
            print(
                f"[gpu_zing] {idx}/{len(zing_cells)} {cid}: {effective_fps:.2f} fps, "
                f"vram={peak_vram_gib:.2f} GiB (smi={live_vram_mib:.0f} MiB, temp={live_temp_c:.1f}C), "
                f"cos={cv_metrics['return_gaze_cosine']:.4f}, "
                f"dirs={cv_metrics['action_directions_verified']}/4, sharp={cv_metrics['sharpness_retention_ratio']:.3f}",
                flush=True,
            )

            if idx == 1 and (args.pilot_gate or args.pilot_only):
                pilot_ok = (live_vram_mib < 0 or live_vram_mib <= args.pilot_max_vram_mib) and (
                    live_temp_c < 0 or live_temp_c < args.pilot_max_temp_c
                )
                pilot_info = {
                    "model": "zing-0.5",
                    "cellId": cid,
                    "peak_vram_gib": peak_vram_gib,
                    "nvidia_smi_vram_mib": live_vram_mib,
                    "nvidia_smi_temp_c": live_temp_c,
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
