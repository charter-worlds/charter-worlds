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


def _query_live_gpu_telemetry() -> tuple[float | None, float | None, str | None]:
    """Query current GPU VRAM (MiB) and temperature (C) via nvidia-smi."""
    try:
        proc = subprocess.run(
            ["nvidia-smi", "--query-gpu=memory.used,temperature.gpu", "--format=csv,noheader,nounits"],
            capture_output=True,
            text=True,
            timeout=5,
        )
    except (subprocess.TimeoutExpired, FileNotFoundError, OSError) as exc:
        return None, None, f"{type(exc).__name__}: {exc}"
    if proc.returncode != 0 or not proc.stdout.strip():
        return None, None, (proc.stderr or proc.stdout or f"nvidia-smi rc={proc.returncode}").strip()
    try:
        first_line = proc.stdout.strip().splitlines()[0].strip()
        parts = [p.strip() for p in first_line.split(",")]
        return float(parts[0]), float(parts[1]), None
    except (IndexError, ValueError) as exc:
        return None, None, f"nvidia-smi parse error: {exc}"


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


def _terminate_process_tree(proc: subprocess.Popen[Any], grace_s: float = 5.0) -> None:
    if proc.poll() is not None:
        return
    if os.name == "nt":
        try:
            subprocess.run(
                ["taskkill", "/PID", str(proc.pid), "/T", "/F"],
                capture_output=True,
                text=True,
                timeout=max(5.0, grace_s),
            )
        except (subprocess.TimeoutExpired, FileNotFoundError, OSError):
            try:
                proc.kill()
            except OSError:
                pass
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            pass
        return
    try:
        proc.terminate()
        proc.wait(timeout=grace_s)
    except subprocess.TimeoutExpired:
        proc.kill()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            pass


def _detect_image_mime(raw: bytes, fallback_suffix: str = "") -> str:
    """Detect image MIME type from header magic bytes, falling back to file extension."""
    if raw.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if raw.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if len(raw) >= 12 and raw[:4] == b"RIFF" and raw[8:12] == b"WEBP":
        return "image/webp"
    if raw.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif"
    suffix = fallback_suffix.lower()
    if suffix in (".jpg", ".jpeg"):
        return "image/jpeg"
    if suffix == ".webp":
        return "image/webp"
    if suffix == ".gif":
        return "image/gif"
    return "image/png"


def _read_log_tail(log_path: Path | None, *, max_lines: int = 40, max_chars: int = 4000) -> str:
    """Return a bounded trailing snippet from a subprocess log file."""
    if log_path is None or not log_path.exists():
        return ""
    try:
        text = log_path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return ""
    lines = text.splitlines()[-max_lines:]
    tail = "\n".join(lines).strip()
    if len(tail) > max_chars:
        return tail[-max_chars:]
    return tail


def _run_with_vram_monitor(
    cmd: list[str],
    *,
    cwd: str,
    env: dict[str, str],
    poll_interval_s: float = 0.25,
    timeout_s: float = 600.0,
    soft_abort_file: Path | None = None,
    log_file: Path | None = None,
) -> tuple[int, float | None, float, float, str | None, bool]:
    """Run a subprocess with bounded timeout, soft-abort watching, and nvidia-smi VRAM/temp polling.

    Returns `(returncode, peak_vram_gib, peak_vram_mib, peak_temp_c, telemetry_error, soft_aborted)`.
    """
    stop_event = threading.Event()
    stats_lock = threading.Lock()
    peak_mib: float | None = None
    peak_temp_c: float | None = None
    last_error: str | None = None
    sample_count = 0

    def _poll_once() -> None:
        nonlocal peak_mib, peak_temp_c, last_error, sample_count
        mib, temp_c, err = _query_live_gpu_telemetry()
        with stats_lock:
            if mib is not None and temp_c is not None:
                sample_count += 1
                if peak_mib is None or mib > peak_mib:
                    peak_mib = mib
                if peak_temp_c is None or temp_c > peak_temp_c:
                    peak_temp_c = temp_c
            elif err:
                last_error = err

    def _poller() -> None:
        while not stop_event.is_set():
            _poll_once()
            stop_event.wait(poll_interval_s)

    started = time.monotonic()
    soft_aborted = False
    timed_out = False
    log_fh = None
    if log_file is not None:
        log_file.parent.mkdir(parents=True, exist_ok=True)
        log_fh = log_file.open("w", encoding="utf-8", errors="replace", buffering=1)
    try:
        proc = subprocess.Popen(
            cmd,
            cwd=cwd,
            env=env,
            stdin=subprocess.DEVNULL,
            stdout=log_fh if log_fh is not None else None,
            stderr=subprocess.STDOUT if log_fh is not None else None,
        )
    except Exception:
        if log_fh is not None:
            log_fh.close()
        raise
    poller_thread = threading.Thread(target=_poller, daemon=True)
    poller_thread.start()
    try:
        while True:
            rc = proc.poll()
            if rc is not None:
                returncode = rc
                break
            if soft_abort_file is not None and soft_abort_file.exists():
                soft_aborted = True
                _terminate_process_tree(proc)
                returncode = proc.returncode if proc.returncode is not None else -1
                break
            if timeout_s > 0 and (time.monotonic() - started) >= timeout_s:
                timed_out = True
                _terminate_process_tree(proc)
                break
            time.sleep(min(poll_interval_s, 0.25))
    finally:
        if proc.poll() is None:
            _terminate_process_tree(proc)
        stop_event.set()
        poller_thread.join(timeout=2.0)
        _poll_once()
        if log_fh is not None:
            log_fh.close()

    if timed_out:
        raise subprocess.TimeoutExpired(cmd=cmd, timeout=timeout_s)

    with stats_lock:
        if peak_mib is not None and peak_temp_c is not None and sample_count > 0:
            return returncode, round(peak_mib / 1024.0, 2), round(peak_mib, 1), round(peak_temp_c, 1), None, soft_aborted
        return returncode, None, -1.0, -1.0, (last_error or "nvidia-smi VRAM/temp telemetry unavailable"), soft_aborted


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


def clear_stale_cell_artifacts(in_dir: Path, out_dir: Path, cid: str) -> Path:
    """Remove stale input JSONs and any prior output directory for `cid` before invoking cli.py."""
    for old_json in in_dir.glob("*.json"):
        old_json.unlink()
    scene_dir = out_dir / cid
    if scene_dir.exists():
        shutil.rmtree(scene_dir)
    return scene_dir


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
    parser.add_argument("--timeout-s", type=float, default=600.0, help="Bounded per-scene subprocess timeout in seconds")
    parser.add_argument("--pilot-gate", action="store_true")
    parser.add_argument("--pilot-only", action="store_true")
    parser.add_argument("--pilot-max-vram-mib", type=float, default=28500.0)
    parser.add_argument("--pilot-max-temp-c", type=float, default=80.0)
    parser.add_argument("--pilot-allow-missing-telemetry", action="store_true")
    parser.add_argument("--soft-abort-file", default="")
    parser.add_argument("--bundle-keyframes-dir", default="")
    args = parser.parse_args()
    if args.timeout_s <= 0:
        raise ValueError(f"--timeout-s must be > 0, got {args.timeout_s}")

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
    soft_abort_path = Path(args.soft_abort_file).resolve() if args.soft_abort_file else None
    seeds_dir = artifacts_dir / "seeds"
    strips_dir = artifacts_dir / "keyframes"
    in_dir = artifacts_dir / "flash_inputs"
    out_dir = artifacts_dir / "flash_outputs"
    logs_dir = artifacts_dir / "logs"
    for d in (artifacts_dir, progress_dir, seeds_dir, strips_dir, in_dir, out_dir, logs_dir):
        d.mkdir(parents=True, exist_ok=True)

    cameras = build_orbit_cameras(24, 704, 480)
    env = os.environ.copy()
    env.setdefault("PYTORCH_CUDA_ALLOC_CONF", "expandable_segments:True")
    base_cmd = [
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
        base_cmd.append("--offload_vae")
    if args.ckpt:
        base_cmd.extend(["--ckpt", str(Path(args.ckpt).resolve())])

    out_records: list[dict[str, Any]] = []
    failed_cells: list[tuple[str, str]] = []

    for idx, cell in enumerate(flash_cells, start=1):
        if soft_abort_path is not None and soft_abort_path.exists():
            print(
                f"[gpu_flashworld] Soft-abort flag detected before cell {idx}; flushing {len(out_records)} cells.",
                flush=True,
            )
            break

        cid = cell["cellId"]
        # Remove stale input JSONs and prior output artifacts so cli.py cannot leave stale files to be re-scored
        clear_stale_cell_artifacts(in_dir, out_dir, cid)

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
            img_bytes = seed_img.read_bytes()
            mime = _detect_image_mime(img_bytes, seed_img.suffix)
            b64 = base64.b64encode(img_bytes).decode("ascii")
            payload["image_prompt"] = f"data:{mime};base64,{b64}"
        (in_dir / f"{cid}.json").write_text(json.dumps(payload), encoding="utf-8")

        cell_log = logs_dir / f"{cid}.log"
        print(
            f"[gpu_flashworld] {idx}/{len(flash_cells)} {cid}: running CLI (timeout={args.timeout_s:.0f}s, log={cell_log}): "
            f"{' '.join(base_cmd)}",
            flush=True,
        )
        t0 = time.perf_counter()
        returncode, peak_vram_gib, live_vram_mib, live_temp_c, vram_telemetry_error, soft_aborted = (
            _run_with_vram_monitor(
                base_cmd,
                cwd=str(args.flash_repo),
                env=env,
                timeout_s=args.timeout_s,
                soft_abort_file=soft_abort_path,
                log_file=cell_log,
            )
        )
        bake_s = time.perf_counter() - t0
        if soft_aborted:
            print(
                f"[gpu_flashworld] Soft-abort flag triggered during cell {idx} ({cid}); "
                f"flushing {len(out_records)} completed cells.",
                flush=True,
            )
            break
        if returncode != 0:
            tail = _read_log_tail(cell_log)
            detail = f"\nLast output ({cell_log}):\n{tail}" if tail else f" (log: {cell_log}, no output captured)"
            raise RuntimeError(
                f"FlashWorld cli.py exited with code {returncode} for cell {cid}. "
                f"Inspect {cell_log} for full diagnostics.{detail}"
            )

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
                "bake_seconds": round(bake_s, 2),
                "spz_bytes": spz_bytes,
                "peak_vram_gib": peak_vram_gib,
                "nvidia_smi_vram_mib": live_vram_mib,
                "nvidia_smi_temp_c": live_temp_c,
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
            (artifacts_dir / "flashworld_results.json").write_text(
                json.dumps(out_records, indent=2) + "\n", encoding="utf-8"
            )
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
                        "nvidia_smi_vram_mib": live_vram_mib,
                        "temp_c": live_temp_c,
                    }
                )
                + "\n",
                encoding="utf-8",
            )
            print(
                f"[gpu_flashworld] {idx}/{len(flash_cells)} {cid}: FAILED ({err_text}), "
                f"vram={peak_vram_gib} GiB (smi={live_vram_mib:.0f} MiB, temp={live_temp_c:.1f}C)",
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

        measured_effective_fps = round(cv_metrics["frames_evaluated"] / max(bake_s, 0.1), 2)
        measured_ttff_ms = round(bake_s * 1000.0, 1)
        metrics = {
            **cv_metrics,
            # Distinguish static browser WebGPU playback target from measured bake throughput
            "return_gaze_cosine_3dgs_ceiling": 1.0,
            "bake_seconds": round(bake_s, 2),
            "ttff_ms": measured_ttff_ms,
            "effective_fps": measured_effective_fps,
            "static_playback_target_fps": 60.0,
            "spz_bytes": spz_bytes,
            "peak_vram_gib": peak_vram_gib,
            "nvidia_smi_vram_mib": live_vram_mib,
            "nvidia_smi_temp_c": live_temp_c,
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
        (artifacts_dir / "flashworld_results.json").write_text(
            json.dumps(out_records, indent=2) + "\n", encoding="utf-8"
        )
        (progress_dir / f"cell_flash_{idx:02d}_{cid}.json").write_text(
            json.dumps(
                {
                    "model": "flashworld",
                    "index": idx,
                    "total": len(flash_cells),
                    "cellId": cid,
                    "status": "ok",
                    "fps": measured_effective_fps,
                    "ttff_ms": measured_ttff_ms,
                    "spz_bytes": spz_bytes,
                    "peak_vram_gib": peak_vram_gib,
                    "nvidia_smi_vram_mib": live_vram_mib,
                    "temp_c": live_temp_c,
                }
            )
            + "\n",
            encoding="utf-8",
        )
        print(
            f"[gpu_flashworld] {idx}/{len(flash_cells)} {cid}: spz={spz_bytes} B, bake={bake_s:.2f}s, "
            f"eff_fps={measured_effective_fps:.2f}, vram={peak_vram_gib} GiB "
            f"(smi={live_vram_mib:.0f} MiB, temp={live_temp_c:.1f}C)",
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
                "model": "flashworld",
                "cellId": cid,
                "peak_vram_gib": peak_vram_gib,
                "nvidia_smi_vram_mib": live_vram_mib,
                "nvidia_smi_temp_c": live_temp_c,
                "telemetry_available": bool(live_vram_mib >= 0.0 and live_temp_c >= 0.0),
                "passed": pilot_ok,
            }
            (artifacts_dir / "pilot_flashworld.json").write_text(
                json.dumps(pilot_info, indent=2) + "\n", encoding="utf-8"
            )
            print(f"[gpu_flashworld] PILOT GATE cell 1: {json.dumps(pilot_info)}", flush=True)
            if not pilot_ok:
                raise RuntimeError(f"FlashWorld pilot gate failed: {pilot_info}")
            if args.pilot_only:
                break

    (artifacts_dir / "flashworld_results.json").write_text(json.dumps(out_records, indent=2) + "\n", encoding="utf-8")
    if failed_cells:
        summary = ", ".join(f"{cid} ({err})" for cid, err in failed_cells)
        raise RuntimeError(f"FlashWorld failed closed for {len(failed_cells)}/{len(flash_cells)} cell(s): {summary}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
