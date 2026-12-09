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


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--iris-repo", required=True)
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
    parser.add_argument("--soft-abort-file", default="")
    parser.add_argument("--bundle-keyframes-dir", default="")
    args = parser.parse_args()

    iris_root = Path(args.iris_repo).resolve()
    os.chdir(iris_root)
    os.environ["PROJECT_ROOT"] = str(iris_root)
    sys.path.insert(0, str(iris_root))
    sys.path.insert(0, str(Path(__file__).resolve().parent))

    import imageio
    import torch

    if torch.cuda.is_available() and 0.0 < args.memory_fraction < 1.0:
        torch.cuda.set_per_process_memory_fraction(args.memory_fraction, 0)
        print(f"[gpu_iris] Applied per-process CUDA memory fraction: {args.memory_fraction:.2f}", flush=True)
    from abot_world.iris.config import DEFAULT_STREAM_CONFIG, STREAM_HEIGHT, STREAM_WIDTH, VIDEO_FPS
    from abot_world.iris.utils.inference_loader import load_streaming_model
    from abot_world.iris.utils.misc import set_seed
    from metrics_cv import score_video_file

    matrix = json.loads(Path(args.matrix).read_text(encoding="utf-8"))
    iris_cells = [c for c in matrix["cells"] if c["modelId"] == "abot-world-0.5-iris-5b"]
    artifacts_dir = Path(args.artifacts_dir).resolve()
    progress_dir = Path(args.progress_dir).resolve()
    seeds_dir = artifacts_dir / "seeds"
    strips_dir = artifacts_dir / "keyframes"
    videos_dir = artifacts_dir / "iris_videos"
    ref_tmp_dir = artifacts_dir / "iris_refs"
    for d in (artifacts_dir, progress_dir, seeds_dir, strips_dir, videos_dir, ref_tmp_dir):
        d.mkdir(parents=True, exist_ok=True)

    load_t0 = time.perf_counter()
    # Use FantasyDecoder overlay if present; falls back cleanly to default taew2_2
    cfg_path = DEFAULT_STREAM_CONFIG if DEFAULT_STREAM_CONFIG.exists() else None
    pipeline, config, device = load_streaming_model(cfg_path)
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
            if args.soft_abort_file and Path(args.soft_abort_file).exists():
                print(f"[gpu_iris] Soft-abort flag detected before cell {idx}; flushing {len(out_records)} cells.", flush=True)
                break
            cid = cell["cellId"]
            # Prefer Zing Frame-0 plate for matched seed parity; fallback to real chapel-nave anchor
            seed_img = seeds_dir / f"{cell['roomId']}__{cell['artPresetId']}.png"
            if not seed_img.exists() and args.chapel_anchor and Path(args.chapel_anchor).exists():
                seed_img = Path(args.chapel_anchor).resolve()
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
            if args.bundle_keyframes_dir and strip_jpg.exists():
                bk = Path(args.bundle_keyframes_dir)
                bk.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(strip_jpg, bk / strip_jpg.name)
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
                pilot_ok = (live_vram_mib < 0 or live_vram_mib <= args.pilot_max_vram_mib) and (
                    live_temp_c < 0 or live_temp_c < args.pilot_max_temp_c
                )
                pilot_info = {
                    "model": "abot-world-0.5-iris-5b",
                    "cellId": cid,
                    "peak_vram_gib": peak_vram_gib,
                    "nvidia_smi_vram_mib": live_vram_mib,
                    "nvidia_smi_temp_c": live_temp_c,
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
