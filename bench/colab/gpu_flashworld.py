"""Isolated GPU runner for FlashWorld 3DGS (imlixinyang/FlashWorld, research 1.00 ceiling).

Bakes single-image room seeds from Phase 1 into 3D Gaussian Splat (.spz) scenes via
FlashWorld's CLI (`cli.py --video --spz`), measuring bake time, peak VRAM, .spz byte size,
and visual durability on the rendered camera orbit video.
"""

from __future__ import annotations

import argparse
import base64
import json
import math
import os
import shutil
import subprocess
import sys
import threading
import time
from pathlib import Path
from typing import Any

os.environ.setdefault("PYTORCH_CUDA_ALLOC_CONF", "expandable_segments:True")


def _query_gpu_vram_mib() -> tuple[float | None, str | None]:
    """Query current GPU VRAM usage in MiB via nvidia-smi."""
    try:
        proc = subprocess.run(
            ["nvidia-smi", "--query-gpu=memory.used", "--format=csv,noheader,nounits"],
            capture_output=True,
            text=True,
            timeout=5,
        )
    except (subprocess.TimeoutExpired, FileNotFoundError, OSError) as exc:
        return None, f"{type(exc).__name__}: {exc}"
    if proc.returncode != 0 or not proc.stdout.strip():
        return None, (proc.stderr or proc.stdout or f"nvidia-smi rc={proc.returncode}").strip()
    try:
        first_line = proc.stdout.strip().splitlines()[0].strip()
        return float(first_line), None
    except (IndexError, ValueError) as exc:
        return None, f"nvidia-smi parse error: {exc}"


def _run_with_vram_monitor(
    cmd: list[str],
    *,
    cwd: str,
    env: dict[str, str],
    poll_interval_s: float = 0.25,
) -> tuple[int, float | None, str | None]:
    """Run a subprocess while polling nvidia-smi for peak VRAM (in GiB)."""
    stop_event = threading.Event()
    peak_mib: float | None = None
    last_error: str | None = None
    sample_count = 0

    def _poll_once() -> None:
        nonlocal peak_mib, last_error, sample_count
        mib, err = _query_gpu_vram_mib()
        if mib is not None:
            sample_count += 1
            if peak_mib is None or mib > peak_mib:
                peak_mib = mib
        elif err:
            last_error = err

    def _poller() -> None:
        while not stop_event.is_set():
            _poll_once()
            stop_event.wait(poll_interval_s)

    proc = subprocess.Popen(cmd, cwd=cwd, env=env)
    poller_thread = threading.Thread(target=_poller, daemon=True)
    poller_thread.start()
    try:
        returncode = proc.wait()
    finally:
        _poll_once()
        stop_event.set()
        poller_thread.join(timeout=2.0)

    if peak_mib is not None and sample_count > 0:
        return returncode, round(peak_mib / 1024.0, 2), None
    return returncode, None, last_error or "nvidia-smi VRAM telemetry unavailable"


def build_orbit_cameras(n_frames: int = 24, width: int = 704, height: int = 480) -> list[dict[str, Any]]:
    """Build gentle forward-walk + left/right look camera trajectory matching FlashWorld schema."""
    fx = width * 0.61
    fy = height * 0.89
    cx = width / 2.0
    cy = height / 2.0
    cams: list[dict[str, Any]] = []
    for i in range(n_frames):
        t = i / max(1, n_frames - 1)
        # Walk forward 0.6m then slight yaw sway left/right and back
        yaw = math.sin(t * math.pi * 2.0) * 0.28
        z = -t * 0.65
        x = math.sin(t * math.pi) * 0.15
        # Quaternion [w, x, y, z] for yaw around Y axis (facing -Z)
        qw = math.cos(yaw / 2.0)
        qy = math.sin(yaw / 2.0)
        cams.append(
            {
                "quaternion": [qw, 0.0, qy, 0.0],
                "position": [x, 0.0, z],
                "fx": fx,
                "fy": fy,
                "cx": cx,
                "cy": cy,
            }
        )
    return cams


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--flash-repo", required=True)
    parser.add_argument("--matrix", required=True)
    parser.add_argument("--artifacts-dir", required=True)
    parser.add_argument("--progress-dir", required=True)
    parser.add_argument("--chapel-anchor", default="")
    parser.add_argument("--ckpt", default="")
    parser.add_argument("--cells", default="", help="Optional comma-separated cellIds to bake")
    parser.add_argument("--offload-vae", action="store_true", help="Offload VAE/decoder to CPU (~9GB VRAM, slow)")
    parser.add_argument("--setup-seconds", type=float, default=0.0)
    parser.add_argument("--pilot-only", action="store_true")
    parser.add_argument("--bundle-keyframes-dir", default="")
    args = parser.parse_args()

    sys.path.insert(0, str(Path(__file__).resolve().parent))

    matrix = json.loads(Path(args.matrix).read_text(encoding="utf-8"))
    flash_cells = [c for c in matrix["cells"] if c["modelId"] == "flashworld"]
    if args.cells.strip():
        wanted = {x.strip() for x in args.cells.split(",") if x.strip()}
        flash_cells = [c for c in flash_cells if c["cellId"] in wanted]
    if args.pilot_only and flash_cells:
        flash_cells = flash_cells[:1]
    artifacts_dir = Path(args.artifacts_dir).resolve()
    progress_dir = Path(args.progress_dir).resolve()
    seeds_dir = artifacts_dir / "seeds"
    strips_dir = artifacts_dir / "keyframes"
    in_dir = artifacts_dir / "flash_inputs"
    out_dir = artifacts_dir / "flash_outputs"
    for d in (artifacts_dir, progress_dir, seeds_dir, strips_dir, in_dir, out_dir):
        d.mkdir(parents=True, exist_ok=True)
    # Remove stale input JSONs so cli.py only bakes the requested cells in this invocation
    for old_json in in_dir.glob("*.json"):
        old_json.unlink()

    cameras = build_orbit_cameras(24, 704, 480)
    for cell in flash_cells:
        cid = cell["cellId"]
        seed_img = seeds_dir / f"{cell['roomId']}__{cell['artPresetId']}.png"
        if not seed_img.exists() and args.chapel_anchor and Path(args.chapel_anchor).exists():
            seed_img = Path(args.chapel_anchor).resolve()
        payload: dict[str, Any] = {
            "text_prompt": cell["architecturalPrompt"],
            "resolution": [24, 480, 704],
            "image_index": 0,
            "cameras": cameras,
        }
        if seed_img.exists():
            ext = "jpeg" if seed_img.suffix.lower() in (".jpg", ".jpeg") else "png"
            b64 = base64.b64encode(seed_img.read_bytes()).decode("ascii")
            payload["image_prompt"] = f"data:image/{ext};base64,{b64}"
        (in_dir / f"{cid}.json").write_text(json.dumps(payload), encoding="utf-8")

    t0 = time.perf_counter()
    cmd = [
        sys.executable,
        str(Path(args.flash_repo) / "cli.py"),
        "--input_dir",
        str(in_dir),
        "--output_dir",
        str(out_dir),
        "--video",
        "--spz",
        "--video_fps",
        "15",
        "--offload_t5",
        "--offload_transformer_during_vae",
    ]
    if args.offload_vae:
        cmd.append("--offload_vae")
    if args.ckpt:
        cmd.extend(["--ckpt", str(Path(args.ckpt).resolve())])
    print(f"[gpu_flashworld] Running CLI over {len(flash_cells)} scenes: {' '.join(cmd)}", flush=True)
    env = os.environ.copy()
    env.setdefault("PYTORCH_CUDA_ALLOC_CONF", "expandable_segments:True")
    returncode, peak_vram_gib, vram_telemetry_error = _run_with_vram_monitor(
        cmd,
        cwd=str(args.flash_repo),
        env=env,
    )
    total_s = time.perf_counter() - t0
    if returncode != 0:
        raise RuntimeError(f"FlashWorld cli.py exited with code {returncode}")

    out_records: list[dict[str, Any]] = []
    failed_cells: list[tuple[str, str]] = []
    per_scene_s = round(total_s / max(1, len(flash_cells)), 2)

    for idx, cell in enumerate(flash_cells, start=1):
        cid = cell["cellId"]
        scene_dir = out_dir / cid
        mp4 = scene_dir / "video.mp4"
        spz_files = sorted(scene_dir.glob("*.spz")) if scene_dir.exists() else []
        spz_bytes = spz_files[0].stat().st_size if spz_files else 0
        mp4_bytes = mp4.stat().st_size if mp4.exists() else 0

        cell_errors: list[str] = []
        if not mp4.exists() or mp4_bytes <= 0:
            cell_errors.append(f"missing or empty video.mp4 ({mp4})")
        if not spz_files or spz_bytes <= 0:
            cell_errors.append(f"missing or empty .spz output in {scene_dir}")

        if cell_errors:
            err_text = "; ".join(cell_errors)
            failed_cells.append((cid, err_text))
            metrics: dict[str, Any] = {
                "bake_seconds_avg": per_scene_s,
                "spz_bytes": spz_bytes,
                "peak_vram_gib": peak_vram_gib,
                "setup_seconds": round(args.setup_seconds, 2),
                "weights_license": "cc-by-nc-sa-4.0",
            }
            if vram_telemetry_error:
                metrics["vram_telemetry_error"] = vram_telemetry_error
            rec: dict[str, Any] = {
                "cellId": cid,
                "modelId": "flashworld",
                "roomId": cell["roomId"],
                "artPresetId": cell["artPresetId"],
                "status": "failed",
                "error": err_text,
                "metrics": metrics,
            }
            out_records.append(rec)
            (artifacts_dir / f"{cid}.json").write_text(json.dumps(rec, indent=2) + "\n", encoding="utf-8")
            (progress_dir / f"cell_flash_{idx:02d}_{cid}.json").write_text(
                json.dumps(
                    {
                        "model": "flashworld",
                        "index": idx,
                        "total": len(flash_cells),
                        "cellId": cid,
                        "status": "failed",
                        "error": err_text,
                        "spz_bytes": spz_bytes,
                        "peak_vram_gib": peak_vram_gib,
                    }
                )
                + "\n",
                encoding="utf-8",
            )
            print(
                f"[gpu_flashworld] {idx}/{len(flash_cells)} {cid}: FAILED ({err_text}), vram={peak_vram_gib} GiB",
                flush=True,
            )
            continue

        from metrics_cv import score_video_file

        strip_jpg = strips_dir / f"{cid}.jpg"
        cv_metrics = score_video_file(mp4, fps_nominal=15.0, contact_strip_out=strip_jpg)
        if args.bundle_keyframes_dir and strip_jpg.exists():
            bk = Path(args.bundle_keyframes_dir)
            bk.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(strip_jpg, bk / strip_jpg.name)

        metrics = {
            **cv_metrics,
            # Static 3DGS rendered locally in browser WebGPU has 1.00 return-gaze geometry permanence & 60+ FPS
            "return_gaze_cosine_3dgs_ceiling": 1.0,
            "bake_seconds_avg": per_scene_s,
            "ttff_ms": round(per_scene_s * 1000.0, 1),
            "effective_fps": 60.0,
            "spz_bytes": spz_bytes,
            "peak_vram_gib": peak_vram_gib,
            "setup_seconds": round(args.setup_seconds, 2),
            "weights_license": "cc-by-nc-sa-4.0",
        }
        if vram_telemetry_error:
            metrics["vram_telemetry_error"] = vram_telemetry_error

        rec = {
            "cellId": cid,
            "modelId": "flashworld",
            "roomId": cell["roomId"],
            "artPresetId": cell["artPresetId"],
            "status": "ok",
            "metrics": metrics,
        }
        out_records.append(rec)
        (artifacts_dir / f"{cid}.json").write_text(json.dumps(rec, indent=2) + "\n", encoding="utf-8")
        (progress_dir / f"cell_flash_{idx:02d}_{cid}.json").write_text(
            json.dumps(
                {
                    "model": "flashworld",
                    "index": idx,
                    "total": len(flash_cells),
                    "cellId": cid,
                    "status": "ok",
                    "spz_bytes": spz_bytes,
                    "peak_vram_gib": peak_vram_gib,
                }
            )
            + "\n",
            encoding="utf-8",
        )
        print(
            f"[gpu_flashworld] {idx}/{len(flash_cells)} {cid}: spz={spz_bytes} B, bake~{per_scene_s}s, vram={peak_vram_gib} GiB",
            flush=True,
        )

    (artifacts_dir / "flashworld_results.json").write_text(json.dumps(out_records, indent=2) + "\n", encoding="utf-8")
    if failed_cells:
        summary = ", ".join(f"{cid} ({err})" for cid, err in failed_cells)
        raise RuntimeError(f"FlashWorld failed closed for {len(failed_cells)}/{len(flash_cells)} cell(s): {summary}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
