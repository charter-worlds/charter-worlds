#!/usr/bin/env python3
"""2-second GPU + Host RAM vitals monitor & proactive soft-abort supervisor (CW-TRACKB-W1-004).

Spawns the target evaluation command as a supervised child process while polling:
  - `nvidia-smi --query-gpu=timestamp,temperature.gpu,power.draw,utilization.gpu,memory.used,memory.total --format=csv,noheader,nounits`
  - Windows host physical RAM (`GlobalMemoryStatusEx`) every 2.0 seconds

Streams live JSONL samples to `--vitals-jsonl`, triggers a proactive soft-abort if 2 consecutive
samples breach `VRAM >= 29800 MiB`, `Temp >= 82 C`, or `Host RAM >= 85%`, enforces hard `--wall-s`,
and writes overall + per-phase `peak / mean / p95` aggregates to `--summary-json`.
"""

from __future__ import annotations

import argparse
import ctypes
import json
import math
import os
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


class _MEMORYSTATUSEX(ctypes.Structure):
    _fields_ = [
        ("dwLength", ctypes.c_ulong),
        ("dwMemoryLoad", ctypes.c_ulong),
        ("ullTotalPhys", ctypes.c_ulonglong),
        ("ullAvailPhys", ctypes.c_ulonglong),
        ("ullTotalPageFile", ctypes.c_ulonglong),
        ("ullAvailPageFile", ctypes.c_ulonglong),
        ("ullTotalVirtual", ctypes.c_ulonglong),
        ("ullAvailVirtual", ctypes.c_ulonglong),
        ("ullAvailExtendedVirtual", ctypes.c_ulonglong),
    ]


_RAM_UNAVAILABLE_WARNED = False


def parse_proc_meminfo(content: str) -> dict[str, float] | None:
    """Parse Linux/WSL/Colab `/proc/meminfo` (kB) into MiB + used percentage."""
    values_kb: dict[str, float] = {}
    for line in content.splitlines():
        if ":" not in line:
            continue
        key, rest = line.split(":", 1)
        tokens = rest.strip().split()
        if not tokens:
            continue
        try:
            values_kb[key.strip()] = float(tokens[0])
        except ValueError:
            continue

    total_kb = values_kb.get("MemTotal")
    if total_kb is None or total_kb <= 0.0:
        return None
    avail_kb = values_kb.get("MemAvailable")
    if avail_kb is None:
        if "MemFree" not in values_kb:
            return None
        avail_kb = (
            values_kb.get("MemFree", 0.0)
            + values_kb.get("Buffers", 0.0)
            + values_kb.get("Cached", 0.0)
        )

    total_mib = total_kb / 1024.0
    avail_mib = max(0.0, min(total_mib, avail_kb / 1024.0))
    used_mib = max(0.0, total_mib - avail_mib)
    used_pct = (used_mib / total_mib) * 100.0 if total_mib > 0 else 0.0
    return {
        "ram_total_mib": round(total_mib, 1),
        "ram_free_mib": round(avail_mib, 1),
        "ram_used_mib": round(used_mib, 1),
        "ram_used_pct": round(used_pct, 2),
    }


def query_host_ram(proc_meminfo_path: Path | None = None) -> dict[str, float | None]:
    """Read host physical RAM usage on Windows (`GlobalMemoryStatusEx`) or Linux/WSL/Colab (`/proc/meminfo`)."""
    global _RAM_UNAVAILABLE_WARNED
    if proc_meminfo_path is None and os.name == "nt":
        stat = _MEMORYSTATUSEX()
        stat.dwLength = ctypes.sizeof(_MEMORYSTATUSEX)
        if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(stat)):
            total_mib = stat.ullTotalPhys / (1024.0 * 1024.0)
            avail_mib = stat.ullAvailPhys / (1024.0 * 1024.0)
            used_mib = max(0.0, total_mib - avail_mib)
            used_pct = (used_mib / total_mib) * 100.0 if total_mib > 0 else float(stat.dwMemoryLoad)
            return {
                "ram_total_mib": round(total_mib, 1),
                "ram_free_mib": round(avail_mib, 1),
                "ram_used_mib": round(used_mib, 1),
                "ram_used_pct": round(used_pct, 2),
            }

    meminfo_path = proc_meminfo_path if proc_meminfo_path is not None else Path("/proc/meminfo")
    try:
        parsed = parse_proc_meminfo(meminfo_path.read_text(encoding="utf-8"))
        if parsed is not None:
            return dict(parsed)
    except OSError:
        pass

    if not _RAM_UNAVAILABLE_WARNED:
        _RAM_UNAVAILABLE_WARNED = True
        print(
            f"[vitals_monitor] WARNING: host RAM telemetry unavailable (os.name={os.name!r}, path={meminfo_path})",
            file=sys.stderr,
            flush=True,
        )
    return {"ram_total_mib": None, "ram_free_mib": None, "ram_used_mib": None, "ram_used_pct": None}


def update_breach_streak(breach_streak: int, *, gpu_ok: bool, reasons: list[str]) -> int:
    """Update consecutive breach streak without resetting on transient GPU polling failures."""
    if reasons:
        return breach_streak + 1
    if gpu_ok:
        return 0
    return breach_streak


def _opt_float(raw: str, decimals: int) -> float | None:
    """Parse an optional nvidia-smi numeric field, mapping [N/A]/[Not Supported] to None."""
    cleaned = raw.strip()
    if not cleaned or cleaned.lower() in (
        "[n/a]",
        "n/a",
        "[not supported]",
        "not supported",
        "[unknown error]",
        "none",
    ):
        return None
    try:
        value = float(cleaned)
    except ValueError:
        return None
    if not math.isfinite(value):
        return None
    return round(value, decimals)


def query_nvidia_smi() -> dict[str, Any]:
    """Poll single-GPU telemetry via nvidia-smi."""
    cmd = [
        "nvidia-smi",
        "--query-gpu=timestamp,temperature.gpu,power.draw,utilization.gpu,memory.used,memory.total",
        "--format=csv,noheader,nounits",
    ]
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=5)
    except (subprocess.TimeoutExpired, FileNotFoundError, OSError) as exc:
        return {"ok": False, "error": f"{type(exc).__name__}: {exc}"}
    if proc.returncode != 0 or not proc.stdout.strip():
        err = (proc.stderr or proc.stdout).strip()
        return {"ok": False, "error": err or f"nvidia-smi exited with code {proc.returncode} and no output"}
    first = proc.stdout.strip().splitlines()[0]
    parts = [p.strip() for p in first.split(",")]
    if len(parts) < 6:
        return {"ok": False, "error": f"unexpected nvidia-smi row: {first}"}
    gpu_temp_c = _opt_float(parts[1], 2)
    power_draw_w = _opt_float(parts[2], 2)
    gpu_util_pct = _opt_float(parts[3], 2)
    vram_used_mib = _opt_float(parts[4], 1)
    vram_total_mib = _opt_float(parts[5], 1)
    if all(v is None for v in (gpu_temp_c, power_draw_w, gpu_util_pct, vram_used_mib, vram_total_mib)):
        return {"ok": False, "error": f"no numeric GPU telemetry in nvidia-smi row: {first}"}
    return {
        "ok": True,
        "nvidia_timestamp": parts[0],
        "gpu_temp_c": gpu_temp_c,
        "power_draw_w": power_draw_w,
        "gpu_util_pct": gpu_util_pct,
        "vram_used_mib": vram_used_mib,
        "vram_total_mib": vram_total_mib,
    }


def _percentile(values: list[float], pct: float) -> float:
    if not values:
        return 0.0
    xs = sorted(values)
    if len(xs) == 1:
        return round(xs[0], 2)
    k = (len(xs) - 1) * (pct / 100.0)
    f = math.floor(k)
    c = math.ceil(k)
    if f == c:
        return round(xs[int(k)], 2)
    return round(xs[f] + (xs[c] - xs[f]) * (k - f), 2)


def aggregate_metrics(rows: list[dict[str, Any]]) -> dict[str, Any]:
    def stats_for(key: str) -> dict[str, float]:
        vals = [float(r[key]) for r in rows if key in r and r[key] is not None]
        if not vals:
            return {"peak": 0.0, "mean": 0.0, "p95": 0.0}
        return {
            "peak": round(max(vals), 2),
            "mean": round(sum(vals) / len(vals), 2),
            "p95": _percentile(vals, 95.0),
        }

    gpu_samples = sum(1 for r in rows if r.get("vram_used_mib") is not None)
    ram_samples = sum(1 for r in rows if r.get("ram_used_pct") is not None)
    return {
        "samples": len(rows),
        "gpu_samples": gpu_samples,
        "ram_samples": ram_samples,
        "vram_used_mib": stats_for("vram_used_mib"),
        "gpu_temp_c": stats_for("gpu_temp_c"),
        "power_draw_w": stats_for("power_draw_w"),
        "gpu_util_pct": stats_for("gpu_util_pct"),
        "ram_used_pct": stats_for("ram_used_pct"),
    }


def wait_for_soft_abort_exit(
    proc: subprocess.Popen[Any],
    soft_abort_grace_s: float,
    poll_interval_s: float = 0.25,
) -> bool:
    """Wait up to soft_abort_grace_s for the child to observe soft_abort_file and exit cleanly."""
    if proc.poll() is not None:
        return True
    if soft_abort_grace_s <= 0:
        return False
    deadline = time.monotonic() + soft_abort_grace_s
    while time.monotonic() < deadline:
        if proc.poll() is not None:
            return True
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            break
        time.sleep(min(poll_interval_s, remaining))
    return proc.poll() is not None


def terminate_tree(proc: subprocess.Popen[Any], grace_s: float = 10.0) -> None:
    if proc.poll() is not None:
        return
    if os.name == "nt":
        # On Windows, proc.terminate() only kills the direct child (orphaning GPU grandchildren),
        # so always tear down the full process tree directly via taskkill /T /F.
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


def main() -> int:
    parser = argparse.ArgumentParser(description="2s GPU/RAM vitals monitor + soft-abort supervisor")
    parser.add_argument("--vitals-jsonl", required=True)
    parser.add_argument("--summary-json", required=True)
    parser.add_argument("--phase-file", required=True)
    parser.add_argument("--soft-abort-file", required=True)
    parser.add_argument("--interval-s", type=float, default=2.0)
    parser.add_argument("--wall-s", type=float, default=3600.0)
    parser.add_argument("--max-vram-mib", type=float, default=29800.0)
    parser.add_argument("--max-temp-c", type=float, default=82.0)
    parser.add_argument("--max-ram-pct", type=float, default=85.0)
    parser.add_argument("--breach-samples", type=int, default=2)
    parser.add_argument("--soft-abort-grace-s", type=float, default=5.0)
    parser.add_argument("--log-file", default="")
    parser.add_argument("cmd", nargs=argparse.REMAINDER)
    args = parser.parse_args()

    cmd = list(args.cmd)
    if cmd and cmd[0] == "--":
        cmd = cmd[1:]
    if not cmd:
        raise SystemExit("vitals_monitor: missing command after --")

    vitals_path = Path(args.vitals_jsonl)
    summary_path = Path(args.summary_json)
    phase_path = Path(args.phase_file)
    abort_path = Path(args.soft_abort_file)
    for p in (vitals_path.parent, summary_path.parent, phase_path.parent, abort_path.parent):
        p.mkdir(parents=True, exist_ok=True)
    if abort_path.exists():
        abort_path.unlink()
    phase_path.write_text("preflight", encoding="utf-8")

    started_utc = datetime.now(timezone.utc).isoformat()
    t0 = time.monotonic()

    log_fh = open(args.log_file, "w", encoding="utf-8", buffering=1) if args.log_file else None
    child = subprocess.Popen(
        cmd,
        stdin=subprocess.DEVNULL,
        stdout=log_fh if log_fh else None,
        stderr=subprocess.STDOUT if log_fh else None,
    )

    samples: list[dict[str, Any]] = []
    breach_streak = 0
    soft_aborted = False
    soft_abort_reason: str | None = None
    wall_aborted = False

    try:
        with vitals_path.open("w", encoding="utf-8", buffering=1) as vfh:
            while True:
                now_utc = datetime.now(timezone.utc).isoformat()
                elapsed_s = round(time.monotonic() - t0, 2)
                phase = "unknown"
                if phase_path.exists():
                    try:
                        phase = phase_path.read_text(encoding="utf-8").strip() or "unknown"
                    except OSError:
                        pass

                gpu = query_nvidia_smi()
                ram = query_host_ram()

                reasons: list[str] = []
                gpu_ok = bool(gpu.get("ok"))
                has_threshold_metric = False
                if gpu_ok:
                    if gpu.get("vram_used_mib") is not None:
                        has_threshold_metric = True
                        if float(gpu["vram_used_mib"]) >= args.max_vram_mib:
                            reasons.append(f"vram={gpu['vram_used_mib']}MiB>={args.max_vram_mib}")
                    if gpu.get("gpu_temp_c") is not None:
                        has_threshold_metric = True
                        if float(gpu["gpu_temp_c"]) >= args.max_temp_c:
                            reasons.append(f"temp={gpu['gpu_temp_c']}C>={args.max_temp_c}")
                ram_pct = ram.get("ram_used_pct")
                if ram_pct is not None and float(ram_pct) >= args.max_ram_pct:
                    reasons.append(f"ram={ram_pct}%>={args.max_ram_pct}")

                breach_streak = update_breach_streak(breach_streak, gpu_ok=has_threshold_metric, reasons=reasons)

                row: dict[str, Any] = {
                    "timestamp_utc": now_utc,
                    "elapsed_s": elapsed_s,
                    "phase": phase,
                    **({k: v for k, v in gpu.items() if k != "ok"} if gpu.get("ok") else {"gpu_error": gpu.get("error")}),
                    **ram,
                    "breach_reasons": reasons,
                    "breach_streak": breach_streak,
                }
                samples.append(row)
                vfh.write(json.dumps(row) + "\n")
                vfh.flush()

                if breach_streak >= args.breach_samples and not soft_aborted:
                    soft_aborted = True
                    soft_abort_reason = "; ".join(reasons)
                    abort_path.write_text(
                        json.dumps({"reason": soft_abort_reason, "timestamp_utc": now_utc, "phase": phase}) + "\n",
                        encoding="utf-8",
                    )
                    print(
                        f"[vitals_monitor] PROACTIVE SOFT-ABORT ({breach_streak} consecutive breaches): "
                        f"{soft_abort_reason} (waiting up to {args.soft_abort_grace_s:.1f}s for graceful flush)",
                        flush=True,
                    )
                    if not wait_for_soft_abort_exit(child, args.soft_abort_grace_s):
                        terminate_tree(child, grace_s=15.0)
                    break

                if elapsed_s >= args.wall_s and not wall_aborted:
                    wall_aborted = True
                    soft_aborted = True
                    soft_abort_reason = f"wall_s cap reached ({elapsed_s}s >= {args.wall_s}s)"
                    abort_path.write_text(
                        json.dumps({"reason": soft_abort_reason, "timestamp_utc": now_utc, "phase": phase}) + "\n",
                        encoding="utf-8",
                    )
                    print(
                        f"[vitals_monitor] WALL CAP REACHED: {soft_abort_reason} "
                        f"(waiting up to {args.soft_abort_grace_s:.1f}s for graceful flush)",
                        flush=True,
                    )
                    if not wait_for_soft_abort_exit(child, args.soft_abort_grace_s):
                        terminate_tree(child, grace_s=15.0)
                    break

                if child.poll() is not None:
                    break
                time.sleep(max(0.5, args.interval_s))
    finally:
        if child.poll() is None:
            terminate_tree(child, grace_s=10.0)
        if log_fh:
            log_fh.close()

    # Wait briefly for WDDM VRAM release and capture post-run idle sample
    time.sleep(2.0)
    post_gpu = query_nvidia_smi()
    post_ram = query_host_ram()
    post_idle_vram = (
        float(post_gpu["vram_used_mib"])
        if post_gpu.get("ok") and post_gpu.get("vram_used_mib") is not None
        else -1.0
    )

    by_phase: dict[str, Any] = {}
    phase_names = []
    for r in samples:
        p = str(r.get("phase", "unknown"))
        if p not in phase_names:
            phase_names.append(p)
    for p in phase_names:
        sub = [r for r in samples if str(r.get("phase", "unknown")) == p]
        by_phase[p] = aggregate_metrics(sub)

    overall_metrics = aggregate_metrics(samples)
    summary = {
        "schema_version": "1.0.0",
        "grant_id": "CW-TRACKB-W1-004",
        "started_at_utc": started_utc,
        "finished_at_utc": datetime.now(timezone.utc).isoformat(),
        "elapsed_s": round(time.monotonic() - t0, 2),
        "child_returncode": int(child.returncode if child.returncode is not None else -1),
        "thresholds": {
            "max_vram_mib": args.max_vram_mib,
            "max_temp_c": args.max_temp_c,
            "max_ram_pct": args.max_ram_pct,
            "breach_samples": args.breach_samples,
            "soft_abort_grace_s": args.soft_abort_grace_s,
            "wall_s": args.wall_s,
        },
        "soft_aborted": soft_aborted,
        "soft_abort_reason": soft_abort_reason,
        "overall": overall_metrics,
        "by_phase": by_phase,
        "post_run_idle": {
            "vram_used_mib": post_idle_vram,
            "gpu_temp_c": post_gpu.get("gpu_temp_c") if post_gpu.get("ok") else None,
            "power_draw_w": post_gpu.get("power_draw_w") if post_gpu.get("ok") else None,
            "ram_used_pct": post_ram.get("ram_used_pct"),
            "idle_vram_le_3500_mib": bool(0 <= post_idle_vram <= 3500.0),
        },
    }
    summary_path.write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
    print(
        f"[vitals_monitor] Done rc={summary['child_returncode']} samples={overall_metrics['samples']} "
        f"(gpu={overall_metrics['gpu_samples']}, ram={overall_metrics['ram_samples']}) "
        f"peak_vram={summary['overall']['vram_used_mib']['peak']}MiB "
        f"peak_temp={summary['overall']['gpu_temp_c']['peak']}C "
        f"peak_power={summary['overall']['power_draw_w']['peak']}W "
        f"peak_ram={summary['overall']['ram_used_pct']['peak']}% "
        f"post_idle_vram={post_idle_vram}MiB",
        flush=True,
    )
    return 0 if (summary["child_returncode"] == 0 and not soft_aborted) else max(1, abs(summary["child_returncode"]))


if __name__ == "__main__":
    raise SystemExit(main())
