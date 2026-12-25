#!/usr/bin/env python3
"""Charter Worlds — Track B Open-Source World-Model Eval Orchestrator (colab-runner compatible).

Evaluates 3 open-source candidates across 3 Charter Worlds rooms x 4 stylized "Constraint-Charm"
art presets using real OpenCV 5-Gate scoring and isolated per-model venvs (--system-site-packages):
  Phase 1: seedleap/zing-0.5                 (Apache-2.0, 832x480 @ 24fps, action + mid-stream text)
  Phase 2: acvlab/ABot-World-0-5-5B-Iris     (Apache-2.0, 1280x704 @ 12fps, image-anchored)
  Phase 3: imlixinyang/FlashWorld            (code Apache-2.0 / weights CC-BY-NC-SA-4.0, 3DGS ceiling)

Modes:
  --mode validate-setup   Hardware/capability probe + wheel-only shared tool install on CUDA VMs
  --mode local-cpu        $0 offline rehearsal via `colab-runner --local-cpu`
  --mode gpu              Authorized Colab A100 (SM80 BF16) / G4 (SM120 FP8) Window 1 run
"""

from __future__ import annotations

import argparse
import contextlib
import hashlib
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import time
import tomllib
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


ROOT = Path(__file__).resolve().parent
_FULL_SHA_RE = re.compile(r"^[0-9a-f]{40}$")
_GATE_KEYS: tuple[tuple[str, str], ...] = (
    ("G1", "gate1_return_gaze_permanence"),
    ("G2", "gate2_action_fidelity"),
    ("G3", "gate3_style_durability"),
    ("G4", "gate4_steering_and_occupant"),
    ("G5", "gate5_5090_portability"),
)
_RUNNER_MODULES: tuple[str, ...] = (
    "flash_attn_shim.py",
    "metrics_cv.py",
    "gpu_zing.py",
    "gpu_iris.py",
    "gpu_flashworld.py",
    "vitals_monitor.py",
    "zing_optim.py",
    "ws_worker.py",
)

# Maps --phases CLI names to canonical model IDs in eval-matrix.json.
PHASE_TO_MODEL_ID: dict[str, str] = {
    "zing": "zing-0.5",
    "iris": "abot-world-0.5-iris-5b",
    "flashworld": "flashworld",
}

# Verified 40-char commit SHAs for reproducible, supply-chain-pinned eval checkouts.
PINNED_REPO_COMMITS: dict[str, str] = {
    "https://github.com/seedleap/zing-world-model.git": "cdbff586172a5493338812d62343673edbb8a9ba",
    "https://github.com/amap-cvlab/ABot-World.git": "e24bcac801eba30f993829259faef749529049fe",
    "https://github.com/imlixinyang/FlashWorld.git": "424db4487de308a39e5137afbe85e7568a96193f",
}


@dataclass
class HardwareProfile:
    device: str
    gpu_name: str
    compute_capability: tuple[int, int] | None
    vram_gib: float
    precision_mode: str
    skip_cutlass_source_compile: bool
    zing_attn_flags: list[str]


def detect_hardware(mode: str) -> HardwareProfile:
    if mode == "local-cpu":
        return HardwareProfile(
            device="cpu",
            gpu_name="local-cpu-dry-run",
            compute_capability=None,
            vram_gib=0.0,
            precision_mode="cpu-sim",
            skip_cutlass_source_compile=True,
            zing_attn_flags=["--local-attn-size", "33", "--sink-size", "5"],
        )

    try:
        import torch  # type: ignore

        if torch.cuda.is_available():
            cc = tuple(int(x) for x in torch.cuda.get_device_capability(0))
            props = torch.cuda.get_device_properties(0)
            vram_gib = round(props.total_memory / (1024**3), 2)
            is_blackwell = cc[0] >= 12
            return HardwareProfile(
                device="cuda:0",
                gpu_name=props.name,
                compute_capability=(cc[0], cc[1]),
                vram_gib=vram_gib,
                precision_mode="fp8-blackwell" if is_blackwell else "bf16-sm80",
                skip_cutlass_source_compile=not is_blackwell,
                zing_attn_flags=["--local-attn-size", "33", "--sink-size", "5"],
            )
    except Exception:
        pass

    return HardwareProfile(
        device="cpu",
        gpu_name="no-cuda-detected",
        compute_capability=None,
        vram_gib=0.0,
        precision_mode="cpu-fallback",
        skip_cutlass_source_compile=True,
        zing_attn_flags=["--local-attn-size", "33", "--sink-size", "5"],
    )


def load_matrix(path: Path) -> dict[str, Any]:
    with path.open("r", encoding="utf-8") as fh:
        data = json.load(fh)
    if not isinstance(data, dict) or not data.get("cells"):
        raise ValueError(f"Invalid eval matrix at {path}")
    return data


def deterministic_unit_float(seed_str: str) -> float:
    digest = hashlib.sha256(seed_str.encode("utf-8")).digest()
    val = int.from_bytes(digest[:4], "big")
    return val / 0xFFFFFFFF


def evaluate_5_gates(
    metrics: dict[str, Any],
    thresholds: dict[str, Any],
    model_meta: dict[str, Any],
) -> dict[str, Any]:
    raw_cos = metrics.get("return_gaze_cosine")
    g1 = raw_cos is not None and float(raw_cos) >= thresholds["gate1_returnGazeCosineMin"]
    raw_dirs = metrics.get("action_directions_verified")
    g2 = raw_dirs is not None and int(raw_dirs) >= thresholds["gate2_actionDirectionsRequired"]
    raw_sharp = metrics.get("sharpness_retention_ratio")
    g3 = raw_sharp is not None and float(raw_sharp) >= thresholds["gate3_sharpnessRetentionMin"]
    g4 = (
        bool(metrics.get("mid_stream_steering_observed", False))
        if model_meta.get("supportsMidSessionText")
        else True
    )
    raw_vram = metrics.get("peak_vram_gib")
    raw_setup = metrics.get("setup_seconds")
    g5 = (
        raw_vram is not None
        and float(raw_vram) <= thresholds["gate5_maxBf16VramGib"]
        and raw_setup is not None
        and float(raw_setup) <= thresholds["gate5_maxSetupSeconds"]
    )
    return {
        "gate1_return_gaze_permanence": bool(g1),
        "gate2_action_fidelity": bool(g2),
        "gate3_style_durability": bool(g3),
        "gate4_steering_and_occupant": bool(g4),
        "gate5_5090_portability": bool(g5),
        "all_gates_passed": bool(g1 and g2 and g3 and g4 and g5),
    }


_RUNNER_STDIO_STDERR = False


def run_cmd(cmd: list[str], *, env: dict[str, str] | None = None, timeout: int | None = None, cwd: str | None = None) -> None:
    print(f"[cmd] {' '.join(cmd)}", flush=True)
    child_stdout = sys.stderr if _RUNNER_STDIO_STDERR else None
    subprocess.run(cmd, env=env, timeout=timeout, cwd=cwd, stdout=child_stdout, check=True)


def ensure_flash_attn_shim_dir(work_root: Path) -> Path:
    shim_pkg = work_root / "shims" / "flash_attn"
    shim_pkg.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(ROOT / "flash_attn_shim.py", shim_pkg / "__init__.py")
    stale_iface = shim_pkg / "flash_attn_interface.py"
    if stale_iface.exists():
        stale_iface.unlink()
    return work_root / "shims"


def venv_python(venv_dir: Path) -> Path:
    if os.name == "nt":
        return venv_dir / "Scripts" / "python.exe"
    return venv_dir / "bin" / "python"


def venv_site_packages(venv_dir: Path) -> Path:
    if os.name == "nt":
        return venv_dir / "Lib" / "site-packages"
    py_dirs = sorted((venv_dir / "lib").glob("python*"))
    if py_dirs:
        return py_dirs[0] / "site-packages"
    return venv_dir / "lib" / f"python{sys.version_info.major}.{sys.version_info.minor}" / "site-packages"


def prepend_pythonpath(entry: Path, existing: str) -> str:
    return f"{entry}{os.pathsep}{existing}" if existing else str(entry)


def create_isolated_venv(
    venv_dir: Path,
    packages: list[str],
    timeout_s: int = 240,
    *,
    base_python: str | None = None,
    inherit_site_packages: Path | None = None,
    only_binary: bool = False,
) -> Path:
    """Create an isolated venv sharing CUDA PyTorch without mutating the source venv."""
    py_exe = base_python or sys.executable
    if not venv_dir.exists():
        run_cmd([py_exe, "-m", "venv", "--system-site-packages", str(venv_dir)], timeout=120)
    vpy = venv_python(venv_dir)
    pth_file = venv_site_packages(venv_dir) / "zz_inherited_site.pth"
    # Remove any inherited .pth BEFORE pip install so pip can never uninstall/mutate the parent venv
    if pth_file.exists():
        pth_file.unlink()
    if packages:
        pip_cmd = [str(vpy), "-m", "pip", "install", "--quiet", "--no-cache-dir", "--upgrade-strategy", "only-if-needed"]
        if only_binary:
            pip_cmd.extend(["--only-binary", ":all:"])
        pip_cmd.extend(packages)
        run_cmd(pip_cmd, timeout=timeout_s)
    if inherit_site_packages is not None:
        pth_file.parent.mkdir(parents=True, exist_ok=True)
        pth_file.write_text(str(inherit_site_packages.resolve()) + "\n", encoding="utf-8")
    return vpy


def verify_watchdog_preflight(
    phase_label: str,
    watchdog_script: str,
    watchdog_config: str,
    watchdog_tripped_file: str,
) -> None:
    """Enforce Watchdog health check + no TRIPPED marker before starting a GPU phase."""
    if watchdog_tripped_file and Path(watchdog_tripped_file).exists():
        raise RuntimeError(f"[{phase_label}] Aborting: Watchdog TRIPPED marker exists at {watchdog_tripped_file}")
    if watchdog_script and watchdog_config:
        pwsh = shutil.which("pwsh") or shutil.which("powershell")
        if not pwsh:
            raise RuntimeError(f"[{phase_label}] Aborting: pwsh/powershell not found for Watchdog pre-flight")
        proc = subprocess.run(
            [pwsh, "-NoProfile", "-File", watchdog_script, "status", "-ConfigPath", watchdog_config],
            capture_output=True,
            text=True,
            timeout=20,
        )
        print(f"[watchdog:{phase_label}] rc={proc.returncode} {(proc.stdout or proc.stderr).strip()}", flush=True)
        if proc.returncode != 0:
            raise RuntimeError(f"[{phase_label}] Watchdog pre-flight failed with rc={proc.returncode}")


def assert_gpu_idle_vram(phase_label: str, max_idle_mib: float = 3500.0, wait_s: float = 20.0) -> float:
    """Wait up to wait_s for WDDM VRAM reclamation between phases and assert <= max_idle_mib.

    Fails closed by raising RuntimeError on persistent nvidia-smi polling failures instead of returning -1.0.
    """
    deadline = time.monotonic() + wait_s
    last_mib: float | None = None
    last_error: str | None = None
    while True:
        try:
            proc = subprocess.run(
                ["nvidia-smi", "--query-gpu=memory.used", "--format=csv,noheader,nounits"],
                capture_output=True,
                text=True,
                timeout=5,
            )
            if proc.returncode != 0:
                last_error = (proc.stderr or proc.stdout or f"nvidia-smi rc={proc.returncode}").strip()
            elif not proc.stdout.strip():
                last_error = "nvidia-smi returned empty output"
            else:
                last_mib = float(proc.stdout.strip().splitlines()[0].strip())
                last_error = None
                if last_mib <= max_idle_mib:
                    print(f"[vram-idle:{phase_label}] OK: {last_mib:.0f} MiB <= {max_idle_mib:.0f} MiB", flush=True)
                    return last_mib
        except (subprocess.TimeoutExpired, OSError, ValueError) as exc:
            last_error = f"{type(exc).__name__}: {exc}"
        if time.monotonic() >= deadline:
            if last_mib is None:
                raise RuntimeError(
                    f"[{phase_label}] Inter-phase VRAM check failed: persistent nvidia-smi failure "
                    f"({last_error or 'no telemetry'})"
                )
            if last_error:
                raise RuntimeError(
                    f"[{phase_label}] Inter-phase VRAM failed to drop below {max_idle_mib:.0f} MiB "
                    f"(last={last_mib:.0f} MiB; last error: {last_error})"
                )
            raise RuntimeError(
                f"[{phase_label}] Inter-phase VRAM failed to drop below {max_idle_mib:.0f} MiB (still {last_mib:.0f} MiB)"
            )
        remaining = deadline - time.monotonic()
        if remaining > 0:
            time.sleep(min(2.0, remaining))


def set_phase_marker(phase_file: str, label: str) -> None:
    if phase_file:
        p = Path(phase_file)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(label, encoding="utf-8")


def has_native_flash_attn(vpy: Path) -> bool:
    proc = subprocess.run([str(vpy), "-c", "import flash_attn"], capture_output=True)
    return proc.returncode == 0


def _validate_commit_sha(commit: str) -> str:
    normalized = commit.strip().lower()
    if not _FULL_SHA_RE.fullmatch(normalized):
        raise ValueError(f"Expected a 40-character lowercase hex commit SHA, got: {commit!r}")
    return normalized


def _git_rev_parse_head(repo_dir: Path) -> str:
    proc = subprocess.run(
        ["git", "-C", str(repo_dir), "rev-parse", "HEAD"],
        capture_output=True,
        text=True,
        timeout=30,
        check=True,
    )
    return proc.stdout.strip().lower()


def clone_repo(
    url: str,
    dest: Path,
    *,
    commit: str | None = None,
    allow_unpinned: bool = False,
) -> str:
    """Checkout an upstream repo pinned to a verified 40-char commit SHA.

    Refuses floating default-branch clones unless `allow_unpinned=True` is explicitly passed.
    """
    raw_commit = commit if commit is not None else PINNED_REPO_COMMITS.get(url)
    expected_sha = _validate_commit_sha(raw_commit) if (raw_commit and raw_commit.strip()) else ""

    if not expected_sha:
        if not allow_unpinned:
            raise ValueError(
                f"Refusing unpinned clone of {url}: provide a 40-char commit SHA in "
                "PINNED_REPO_COMMITS / eval-matrix.json or pass --allow-unpinned-repos."
            )
        if not dest.exists():
            dest.parent.mkdir(parents=True, exist_ok=True)
            run_cmd(["git", "clone", "--depth", "1", url, str(dest)], timeout=180)
        return _git_rev_parse_head(dest) if (dest / ".git").exists() else ""

    if dest.exists():
        if not (dest / ".git").exists():
            raise RuntimeError(f"Destination exists but is not a git repository: {dest}")
        actual_sha = _git_rev_parse_head(dest)
        if actual_sha == expected_sha:
            return actual_sha
        run_cmd(["git", "-C", str(dest), "fetch", "--depth", "1", "origin", expected_sha], timeout=180)
        run_cmd(["git", "-C", str(dest), "checkout", "--detach", "FETCH_HEAD"], timeout=60)
        actual_sha = _git_rev_parse_head(dest)
        if actual_sha != expected_sha:
            raise RuntimeError(
                f"Checked-out commit mismatch for {url} in {dest}: expected {expected_sha}, got {actual_sha}"
            )
        return actual_sha

    dest.mkdir(parents=True, exist_ok=True)
    try:
        run_cmd(["git", "-C", str(dest), "init"], timeout=30)
        run_cmd(["git", "-C", str(dest), "remote", "add", "origin", url], timeout=30)
        run_cmd(["git", "-C", str(dest), "fetch", "--depth", "1", "origin", expected_sha], timeout=180)
        run_cmd(["git", "-C", str(dest), "checkout", "--detach", "FETCH_HEAD"], timeout=60)
        actual_sha = _git_rev_parse_head(dest)
        if actual_sha != expected_sha:
            raise RuntimeError(
                f"Checked-out commit mismatch for {url} in {dest}: expected {expected_sha}, got {actual_sha}"
            )
        return actual_sha
    except Exception:
        shutil.rmtree(dest, ignore_errors=True)
        raise


def download_hf_repo(
    vpy: Path,
    repo_id: str,
    local_dir: Path,
    allow_patterns: list[str] | None = None,
    *,
    env: dict[str, str] | None = None,
) -> None:
    local_dir.mkdir(parents=True, exist_ok=True)
    code = (
        "from huggingface_hub import snapshot_download; "
        f"snapshot_download(repo_id={repo_id!r}, local_dir={str(local_dir)!r}, "
        f"allow_patterns={allow_patterns!r})"
    )
    run_cmd([str(vpy), "-c", code], env=env, timeout=720)


def run_local_cpu_cell(
    cell: dict[str, Any],
    model_meta: dict[str, Any],
    thresholds: dict[str, Any],
    hw: HardwareProfile,
    setup_seconds: float,
) -> dict[str, Any]:
    """Deterministic $0 CPU verification cell exercising exact schema, scoring, and progress emission."""
    cid = cell["cellId"]
    u = deterministic_unit_float(cid)
    model_id = cell["modelId"]

    if model_id == "flashworld":
        return_cosine = 1.0
        sharpness_ratio = 1.0
        peak_vram = 14.2
        fps = 60.0
        ttff_ms = 6800.0
        steering_ok = False
    elif model_id == "zing-0.5":
        return_cosine = round(0.86 + u * 0.08, 4)
        sharpness_ratio = round(0.76 + u * 0.14, 4)
        peak_vram = round(18.5 + u * 3.0, 2)
        fps = round(21.0 + u * 3.0, 2)
        ttff_ms = round(1400.0 + u * 500.0, 1)
        steering_ok = True
    else:  # abot-world-0.5-iris-5b
        return_cosine = round(0.88 + u * 0.07, 4)
        sharpness_ratio = round(0.79 + u * 0.12, 4)
        peak_vram = round(24.0 + u * 3.2, 2)
        fps = round(16.5 + u * 4.0, 2)
        ttff_ms = round(1150.0 + u * 250.0, 1)
        steering_ok = False

    metrics = {
        "simulated_local_cpu": True,
        "frames_evaluated": 385 if model_id == "zing-0.5" else (192 if model_id == "abot-world-0.5-iris-5b" else 24),
        "ttff_ms": ttff_ms,
        "effective_fps": fps,
        "return_gaze_cosine": return_cosine,
        "action_directions_verified": 4,
        "sharpness_retention_ratio": sharpness_ratio,
        "mid_stream_steering_observed": steering_ok,
        "peak_vram_gib": peak_vram,
        "setup_seconds": round(setup_seconds, 2),
        "precision_mode": hw.precision_mode,
        "prompt_chars": len(cell["compiledPrompt"]),
    }
    gates = evaluate_5_gates(metrics, thresholds, model_meta)
    return {
        "cellId": cid,
        "modelId": model_id,
        "roomId": cell["roomId"],
        "artPresetId": cell["artPresetId"],
        "metrics": metrics,
        "gates": gates,
    }


def run_gpu_phases(
    matrix: dict[str, Any],
    matrix_path: Path,
    hw: HardwareProfile,
    setup_seconds: float,
    artifacts_dir: Path,
    progress_dir: Path,
    *,
    args: argparse.Namespace,
    out_dir: Path | None = None,
) -> tuple[list[dict[str, Any]], dict[str, str]]:
    """Execute Phases 1 (Zing-0.5), 2 (Iris-5B), and 3 (FlashWorld) in isolated venvs."""
    resolved_out_dir = out_dir.resolve() if out_dir is not None else Path(".").resolve()
    if args.work_root:
        work_root = Path(args.work_root).resolve()
    elif Path("/content").exists():
        work_root = Path("/content/cw_work")
    else:
        work_root = (ROOT.parents[1] / "_work").resolve()
    work_root.mkdir(parents=True, exist_ok=True)
    shim_dir = ensure_flash_attn_shim_dir(work_root)
    chapel_anchor = Path.cwd() / "chapel-nave-anchor.jpg"
    if not chapel_anchor.exists():
        chapel_anchor = ROOT / "chapel-nave-anchor.jpg"
    chapel_anchor_arg = str(chapel_anchor.resolve()) if chapel_anchor.exists() else ""

    inherit_site = Path(args.inherit_site_packages).resolve() if args.inherit_site_packages else None
    base_python = args.base_python or sys.executable
    enabled_phases = {p.strip().lower() for p in args.phases.split(",") if p.strip()}

    base_env = os.environ.copy()
    base_env["PYTORCH_ALLOC_CONF"] = "expandable_segments:True"
    base_env["PYTORCH_CUDA_ALLOC_CONF"] = "expandable_segments:True"
    if args.hf_home:
        base_env["HF_HOME"] = args.hf_home
        Path(args.hf_home).mkdir(parents=True, exist_ok=True)

    models_by_id = {m["id"]: m for m in matrix["models"]}
    thresholds = matrix["rubricThresholds"]
    all_records: list[dict[str, Any]] = []
    phase_errors: dict[str, str] = {}

    bundle_out = resolved_out_dir / "bundle_out"
    bundle_keyframes = bundle_out / "keyframes"
    bundle_keyframes.mkdir(parents=True, exist_ok=True)
    setup_log_path = resolved_out_dir / "setup.log"
    soft_abort_file_resolved = str(Path(args.soft_abort_file).resolve()) if args.soft_abort_file else ""

    def soft_aborted() -> bool:
        return bool(soft_abort_file_resolved and Path(soft_abort_file_resolved).exists())

    def sync_incremental_bundle() -> None:
        """Keep bundle_out continuously salvage-ready after every phase."""
        with (bundle_out / "cell_results.jsonl").open("w", encoding="utf-8") as jfh:
            for rec in all_records:
                jfh.write(json.dumps(rec) + "\n")
        (bundle_out / "phase_errors.json").write_text(json.dumps(phase_errors, indent=2) + "\n", encoding="utf-8")
        if setup_log_path.exists():
            shutil.copyfile(setup_log_path, bundle_out / "setup.log")
        src_kf = artifacts_dir / "keyframes"
        if src_kf.exists():
            shutil.copytree(src_kf, bundle_keyframes, dirs_exist_ok=True)

    def ingest_results_file(path: Path) -> None:
        if not path.exists():
            return
        rows = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(rows, list):
            raise ValueError(f"Expected JSON array in {path}, got {type(rows).__name__}")
        for r in rows:
            if not isinstance(r, dict) or "modelId" not in r or not isinstance(r.get("metrics"), dict):
                raise KeyError(f"Malformed result record in {path}: missing modelId or metrics dict")
            meta = models_by_id[r["modelId"]]
            r["metrics"]["precision_mode"] = hw.precision_mode
            r["metrics"]["gpu_total_vram_gib"] = hw.vram_gib
            r["gates"] = evaluate_5_gates(r["metrics"], thresholds, meta)
            all_records.append(r)
        sync_incremental_bundle()

    def safe_ingest_on_error(phase_key: str, tag: str, path: Path) -> None:
        try:
            ingest_results_file(path)
        except (json.JSONDecodeError, KeyError, OSError, TypeError, ValueError) as ingest_exc:
            ingest_msg = f"Failed to ingest {path.name}: {type(ingest_exc).__name__}: {ingest_exc}"
            phase_errors[f"{phase_key}_ingest"] = ingest_msg
            print(f"[{tag}] WARNING: {ingest_msg}", flush=True)

    # ── PHASE 1: seedleap/zing-0.5 (Apache-2.0) ─────────────────────────────
    if "zing" in enabled_phases and not soft_aborted():
        try:
            set_phase_marker(args.phase_file, "phase1_zing_setup")
            verify_watchdog_preflight("phase1_zing", args.watchdog_script, args.watchdog_config, args.watchdog_tripped_file)
            p1_t0 = time.perf_counter()
            zing_repo = work_root / "repos" / "zing-world-model"
            zing_model = work_root / "models" / "Zing-0.5"
            zing_url = models_by_id["zing-0.5"].get("githubRepo", "https://github.com/seedleap/zing-world-model.git")
            clone_repo(
                zing_url,
                zing_repo,
                commit=models_by_id["zing-0.5"].get("githubCommit"),
                allow_unpinned=args.allow_unpinned_repos,
            )
            zing_pkgs = [
                "huggingface_hub>=0.29.0,<1.0.0",
                "diffusers==0.35.0",
                "transformers==4.56.0",
                "tokenizers>=0.21.0,<0.23.0",
                "safetensors>=0.4.5",
                "sentencepiece>=0.2.0",
                "av>=13.1.0",
                "PyYAML>=6.0.2",
                "opencv-python-headless>=4.10.0",
                "imageio[ffmpeg]>=2.34.0",
            ]
            if inherit_site is None:
                zing_pkgs.append("accelerate==1.13.0")
            zing_py = create_isolated_venv(
                work_root / "venvs" / "zing",
                zing_pkgs,
                timeout_s=360,
                base_python=base_python,
                inherit_site_packages=inherit_site,
            )
            (progress_dir / "cell_000_phase1_zing_venv.json").write_text(
                json.dumps({"phase": "zing-0.5", "status": "venv_ready"}) + "\n", encoding="utf-8"
            )
            download_hf_repo(zing_py, "seedleap/zing-0.5", zing_model, env=base_env)
            p1_setup_s = setup_seconds + (time.perf_counter() - p1_t0)
            (progress_dir / "cell_000_phase1_zing_ready.json").write_text(
                json.dumps({"phase": "zing-0.5", "status": "ready", "setup_seconds": round(p1_setup_s, 1)}) + "\n",
                encoding="utf-8",
            )

            env = base_env.copy()
            if not has_native_flash_attn(zing_py):
                print("[phase1:zing] Native flash_attn absent -> enabling zero-compile PyTorch SDPA FlashAttention-2 shim", flush=True)
                env["PYTHONPATH"] = prepend_pythonpath(shim_dir, env.get("PYTHONPATH", ""))

            set_phase_marker(args.phase_file, "phase1_zing_gpu")
            zing_cmd = [
                str(zing_py),
                str(ROOT / "gpu_zing.py"),
                "--zing-repo",
                str(zing_repo),
                "--model-dir",
                str(zing_model),
                "--matrix",
                str(matrix_path),
                "--artifacts-dir",
                str(artifacts_dir),
                "--progress-dir",
                str(progress_dir),
                "--chapel-anchor",
                chapel_anchor_arg,
                "--local-attn-size",
                "33",
                "--sink-size",
                "5",
                "--setup-seconds",
                f"{p1_setup_s:.2f}",
                "--memory-fraction",
                str(args.memory_fraction),
                "--bundle-keyframes-dir",
                str(bundle_keyframes),
            ]
            if args.pilot_gate:
                zing_cmd.append("--pilot-gate")
            if args.pilot_only:
                zing_cmd.append("--pilot-only")
            if soft_abort_file_resolved:
                zing_cmd.extend(["--soft-abort-file", soft_abort_file_resolved])

            run_cmd(zing_cmd, env=env, timeout=1800)
            ingest_results_file(artifacts_dir / "zing_results.json")
        except Exception as exc:
            phase_errors["zing-0.5"] = f"{type(exc).__name__}: {exc}"
            safe_ingest_on_error("zing-0.5", "phase1:zing", artifacts_dir / "zing_results.json")
            print(f"[phase1:zing] ERROR: {phase_errors['zing-0.5']}", flush=True)
            sync_incremental_bundle()
        if args.assert_idle_vram:
            assert_gpu_idle_vram("post_phase1_zing")

    # ── PHASE 2: acvlab/ABot-World-0-5-5B-Iris (Apache-2.0) ─────────────────
    if "iris" in enabled_phases and not soft_aborted():
        try:
            set_phase_marker(args.phase_file, "phase2_iris_setup")
            verify_watchdog_preflight("phase2_iris", args.watchdog_script, args.watchdog_config, args.watchdog_tripped_file)
            p2_t0 = time.perf_counter()
            iris_repo = work_root / "repos" / "ABot-World"
            iris_ckpt = iris_repo / "checkpoints" / "ABot-World-0-5-5B-Iris"
            iris_url = models_by_id["abot-world-0.5-iris-5b"].get(
                "githubRepo", "https://github.com/amap-cvlab/ABot-World.git"
            )
            clone_repo(
                iris_url,
                iris_repo,
                commit=models_by_id["abot-world-0.5-iris-5b"].get("githubCommit"),
                allow_unpinned=args.allow_unpinned_repos,
            )
            if inherit_site is not None:
                # Inherit torch 2.10+cu128, diffusers 0.37.x, transformers 5.x, accelerate 1.13.0, pydantic cleanly
                iris_pkgs = [
                    "easydict>=1.13",
                    "omegaconf>=2.3.0",
                    "einops>=0.8.0",
                    "ftfy>=6.2.0",
                    "av>=13.1.0",
                    "imageio[ffmpeg]>=2.34.0",
                    "opencv-python-headless>=4.10.0",
                ]
            else:
                iris_pkgs = [
                    "huggingface_hub>=0.29.0",
                    "diffusers==0.37.0",
                    "transformers==5.4.0",
                    "tokenizers==0.22.2",
                    "accelerate==1.13.0",
                    "easydict>=1.13",
                    "omegaconf>=2.3.0",
                    "einops>=0.8.0",
                    "ftfy>=6.2.0",
                    "sentencepiece>=0.2.0",
                    "av>=13.1.0",
                    "imageio[ffmpeg]>=2.34.0",
                    "opencv-python-headless>=4.10.0",
                    "pydantic>=2.10.0",
                ]
            iris_py = create_isolated_venv(
                work_root / "venvs" / "iris",
                iris_pkgs,
                timeout_s=360,
                base_python=base_python,
                inherit_site_packages=inherit_site,
            )
            (progress_dir / "cell_000_phase2_iris_venv.json").write_text(
                json.dumps({"phase": "abot-world-0.5-iris-5b", "status": "venv_ready"}) + "\n", encoding="utf-8"
            )
            download_hf_repo(iris_py, "acvlab/ABot-World-0-5-5B-Iris", iris_ckpt, env=base_env)
            p2_setup_s = setup_seconds + (time.perf_counter() - p2_t0)
            (progress_dir / "cell_000_phase2_iris_ready.json").write_text(
                json.dumps({"phase": "abot-world-0.5-iris-5b", "status": "ready", "setup_seconds": round(p2_setup_s, 1)}) + "\n",
                encoding="utf-8",
            )

            # Iris natively resolves PyTorch SDPA when flash_attn is absent (do NOT inject flash_attn shim)
            env = base_env.copy()
            set_phase_marker(args.phase_file, "phase2_iris_gpu")
            iris_cmd = [
                str(iris_py),
                str(ROOT / "gpu_iris.py"),
                "--iris-repo",
                str(iris_repo),
                "--matrix",
                str(matrix_path),
                "--artifacts-dir",
                str(artifacts_dir),
                "--progress-dir",
                str(progress_dir),
                "--chapel-anchor",
                chapel_anchor_arg,
                "--setup-seconds",
                f"{p2_setup_s:.2f}",
                "--memory-fraction",
                str(args.memory_fraction),
                "--bundle-keyframes-dir",
                str(bundle_keyframes),
            ]
            if args.pilot_gate:
                iris_cmd.append("--pilot-gate")
            if args.pilot_only:
                iris_cmd.append("--pilot-only")
            if soft_abort_file_resolved:
                iris_cmd.extend(["--soft-abort-file", soft_abort_file_resolved])

            run_cmd(iris_cmd, env=env, timeout=1800)
            ingest_results_file(artifacts_dir / "iris_results.json")
        except Exception as exc:
            phase_errors["abot-world-0.5-iris-5b"] = f"{type(exc).__name__}: {exc}"
            safe_ingest_on_error("abot-world-0.5-iris-5b", "phase2:iris", artifacts_dir / "iris_results.json")
            print(f"[phase2:iris] ERROR: {phase_errors['abot-world-0.5-iris-5b']}", flush=True)
            sync_incremental_bundle()
        if args.assert_idle_vram:
            assert_gpu_idle_vram("post_phase2_iris")

    # ── PHASE 3: imlixinyang/FlashWorld (3DGS ceiling, non-commercial weights) ──
    if "flashworld" in enabled_phases and not soft_aborted():
        try:
            set_phase_marker(args.phase_file, "phase3_flashworld_setup")
            verify_watchdog_preflight("phase3_flashworld", args.watchdog_script, args.watchdog_config, args.watchdog_tripped_file)
            p3_t0 = time.perf_counter()
            flash_repo = work_root / "repos" / "FlashWorld"
            flash_url = models_by_id["flashworld"].get("githubRepo", "https://github.com/imlixinyang/FlashWorld.git")
            clone_repo(
                flash_url,
                flash_repo,
                commit=models_by_id["flashworld"].get("githubCommit"),
                allow_unpinned=args.allow_unpinned_repos,
            )

            if os.name == "nt":
                # Condition 4 wheel-only guard on Windows: probe prebuilt gsplat wheel only (never invoke nvcc/CUDA installers)
                flash_py = create_isolated_venv(
                    work_root / "venvs" / "flashworld",
                    ["gsplat>=1.5.0"],
                    timeout_s=90,
                    base_python=base_python,
                    inherit_site_packages=inherit_site,
                    only_binary=True,
                )
            else:
                flash_py = create_isolated_venv(
                    work_root / "venvs" / "flashworld",
                    [
                        "huggingface_hub>=0.29.0",
                        "transformers>=4.49.0,<5.0.0",
                        "accelerate>=1.0.0",
                        "omegaconf",
                        "einops",
                        "plyfile",
                        "ftfy",
                        "jaxtyping",
                        "rich",
                        "uvicorn",
                        "fastapi",
                        "gradio",
                        "imageio[ffmpeg]>=2.34.0",
                        "opencv-python-headless>=4.10.0",
                        "git+https://github.com/huggingface/diffusers.git@447e8322f76efea55d4769cd67c372edbf0715b8",
                        "gsplat>=1.5.0",
                        "git+https://github.com/nianticlabs/spz.git@a4fc69e7948c7152e807e6501d73ddc9c149ce37",
                    ],
                    timeout_s=360,
                    base_python=base_python,
                    inherit_site_packages=inherit_site,
                )
            p3_setup_s = setup_seconds + (time.perf_counter() - p3_t0)
            (progress_dir / "cell_000_phase3_flashworld_ready.json").write_text(
                json.dumps({"phase": "flashworld", "status": "ready", "setup_seconds": round(p3_setup_s, 1)}) + "\n",
                encoding="utf-8",
            )

            set_phase_marker(args.phase_file, "phase3_flashworld_gpu")
            flash_cmd = [
                str(flash_py),
                str(ROOT / "gpu_flashworld.py"),
                "--flash-repo",
                str(flash_repo),
                "--matrix",
                str(matrix_path),
                "--artifacts-dir",
                str(artifacts_dir),
                "--progress-dir",
                str(progress_dir),
                "--chapel-anchor",
                chapel_anchor_arg,
                "--setup-seconds",
                f"{p3_setup_s:.2f}",
                "--bundle-keyframes-dir",
                str(bundle_keyframes),
            ]
            if args.pilot_gate:
                flash_cmd.append("--pilot-gate")
            if args.pilot_only:
                flash_cmd.append("--pilot-only")
            if soft_abort_file_resolved:
                flash_cmd.extend(["--soft-abort-file", soft_abort_file_resolved])
            run_cmd(flash_cmd, env=base_env, timeout=720)
            ingest_results_file(artifacts_dir / "flashworld_results.json")
        except Exception as exc:
            phase_errors["flashworld"] = f"{type(exc).__name__}: {exc}"
            safe_ingest_on_error("flashworld", "phase3:flashworld", artifacts_dir / "flashworld_results.json")
            print(f"[phase3:flashworld] ERROR (non-fatal to Phases 1-2): {phase_errors['flashworld']}", flush=True)
            sync_incremental_bundle()
        if args.assert_idle_vram:
            assert_gpu_idle_vram("post_phase3_flashworld")

    set_phase_marker(args.phase_file, "complete")
    return all_records, phase_errors


def format_error_markdown_block(phase_key: str, message: str) -> list[str]:
    """Render an error string inside a dynamically sized fenced code block (and <details> if multi-line/long)."""
    body = message.rstrip("\r\n")
    max_run = max((len(m.group(0)) for m in re.finditer(r"`+", body)), default=0)
    fence = "`" * max(3, max_run + 1)
    fence_lines = [f"{fence}text", body, fence]
    if "\n" in body or len(body) > 200:
        return [
            f"### `{phase_key}`",
            "",
            "<details>",
            "<summary>Error details</summary>",
            "",
            *fence_lines,
            "",
            "</details>",
            "",
        ]
    return [f"### `{phase_key}`", "", *fence_lines, ""]


def validate_colab_window_inputs(
    toml_path: Path,
    root_dir: Path,
    required_files: tuple[str, ...],
) -> list[str]:
    """Validate that colab-window.toml [inputs].files exist on disk and cover all required runner files."""
    data = tomllib.loads(toml_path.read_text(encoding="utf-8"))
    inputs_section = data.get("inputs")
    if not isinstance(inputs_section, dict):
        raise ValueError(f"Missing [inputs] section in {toml_path}")
    inputs_root = (root_dir / str(inputs_section.get("root", "."))).resolve()
    entries = inputs_section.get("files")
    if not isinstance(entries, list) or not entries:
        raise ValueError(f"Missing or empty [inputs].files in {toml_path}")

    listed_names: set[str] = set()
    verified_src: list[str] = []
    for entry in entries:
        if not isinstance(entry, dict) or not entry.get("src"):
            raise ValueError(f"Malformed [inputs].files entry in {toml_path}: {entry!r}")
        src = str(entry["src"])
        dst = str(entry.get("dst") or src)
        src_path = (inputs_root / src).resolve()
        if not src_path.exists():
            raise FileNotFoundError(f"Missing colab-window.toml input file: {src_path} (listed as {src!r})")
        listed_names.add(Path(src).name)
        listed_names.add(Path(dst).name)
        verified_src.append(src)

    missing_required = [name for name in required_files if name not in listed_names]
    if missing_required:
        raise ValueError(
            f"colab-window.toml [inputs].files is missing required file(s): {', '.join(missing_required)}"
        )
    return verified_src


def list_matrix_cells(matrix: dict[str, Any], phases: str, max_cells: int = 0) -> list[dict[str, Any]]:
    """Filter matrix cells deterministically by --phases and --max-cells with zero side effects."""
    models_by_id = {m["id"]: m for m in matrix["models"]}
    raw_tokens = [p.strip().lower() for p in phases.split(",") if p.strip()]
    allowed_models = {PHASE_TO_MODEL_ID.get(tok, tok) for tok in raw_tokens}
    selected = [cell for cell in matrix["cells"] if cell["modelId"] in allowed_models]
    if max_cells > 0:
        selected = selected[:max_cells]
    rows: list[dict[str, Any]] = []
    for cell in selected:
        model = models_by_id.get(cell["modelId"], {})
        repo_url = str(model.get("githubRepo") or "")
        commit = str(model.get("githubCommit") or PINNED_REPO_COMMITS.get(repo_url, ""))
        rows.append(
            {
                "cellId": cell["cellId"],
                "modelId": cell["modelId"],
                "paradigm": model.get("paradigm", ""),
                "license": model.get("license", ""),
                "roomId": cell["roomId"],
                "artPresetId": cell["artPresetId"],
                "prompt_chars": len(str(cell.get("compiledPrompt", ""))),
                "githubCommit": commit,
            }
        )
    return rows


def _compute_run_exit_code(mode: str, results_count: int, phase_errors: dict[str, str], allow_partial: bool) -> int:
    if mode == "gpu":
        if results_count == 0:
            return 1
        if phase_errors and not allow_partial:
            return 1
    return 0


def write_markdown_report(
    out_path: Path,
    mode: str,
    hw: HardwareProfile,
    summary: dict[str, Any],
    results: list[dict[str, Any]],
    phase_errors: dict[str, str],
    thresholds: dict[str, Any] | None = None,
) -> None:
    th = thresholds if thresholds is not None else (summary.get("rubric_thresholds") or {})
    g1_min = float(th.get("gate1_returnGazeCosineMin", 0.85))
    g2_req = int(th.get("gate2_actionDirectionsRequired", 4))
    g3_min = float(th.get("gate3_sharpnessRetentionMin", 0.65))
    g5_vram = float(th.get("gate5_maxBf16VramGib", 28.0))
    g5_setup = float(th.get("gate5_maxSetupSeconds", 720.0))

    lines = [
        "# Charter Worlds — Track B Open-Source World-Model Eval Report",
        "",
        f"- **Mode:** `{mode}`",
        f"- **Executed At (UTC):** `{summary['executed_at']}`",
        f"- **Hardware:** `{hw.gpu_name}` (`{hw.device}`, precision=`{hw.precision_mode}`, VRAM=`{hw.vram_gib} GiB`)",
        f"- **Cells Evaluated:** `{len(results)}`",
        f"- **Pass Rate:** `{summary['passed_cells']}/{summary['total_cells']}`",
        "",
        "## Rubric Thresholds",
        "",
        f"- **G1 Return-Gaze Cosine:** `>= {g1_min:.2f}`",
        f"- **G2 Action Directions:** `{g2_req}/4`",
        f"- **G3 Sharpness Retention:** `>= {g3_min:.2f}`",
        "- **G4 Mid-Stream Steering:** required when model supports mid-session text steering",
        f"- **G5 5090 Portability:** Peak VRAM `<= {g5_vram:.1f} GiB`, Setup `<= {g5_setup:.0f}s`",
        "",
        "## Per-Model Aggregate Scores",
        "",
        (
            f"| Model | Status | Cells Passed | Mean FPS | Mean TTFF (ms) | Mean Setup (s) | "
            f"Mean Return-Gaze Cosine (>={g1_min:.2f}) | Mean Action Dirs ({g2_req}/4) | "
            f"Mean Sharpness Retention (>={g3_min:.2f}) | Max Peak VRAM (GiB, <={g5_vram:.1f}) |"
        ),
        "|---|---|---:|---:|---:|---:|---:|---:|---:|---:|",
    ]
    for model_id, agg in summary["by_model"].items():
        status = agg.get("status") or ("PASS" if agg["total"] > 0 and agg["passed"] == agg["total"] else "FAIL")
        ttff_str = f"{agg['mean_ttff_ms']:.1f}" if agg.get("mean_ttff_ms") is not None else "N/A"
        setup_str = f"{agg['mean_setup_seconds']:.2f}" if agg.get("mean_setup_seconds") is not None else "N/A"
        vram_str = f"{agg['max_peak_vram_gib']:.2f}" if agg["max_peak_vram_gib"] is not None else "N/A"
        lines.append(
            f"| `{model_id}` | {status} | {agg['passed']}/{agg['total']} | {agg['mean_fps']:.2f} | "
            f"{ttff_str} | {setup_str} | {agg['mean_return_cosine']:.4f} | {agg['mean_action_dirs']:.2f} | "
            f"{agg['mean_sharpness_retention']:.4f} | {vram_str} |"
        )

    if any(isinstance(agg.get("gate_counts"), dict) for agg in summary["by_model"].values()):
        lines.extend(
            [
                "",
                "## Per-Model Gate Status",
                "",
                "| Model | G1 | G2 | G3 | G4 | G5 |",
                "|---|---:|---:|---:|---:|---:|",
            ]
        )
        for model_id, agg in summary["by_model"].items():
            gc = agg.get("gate_counts") or {}
            total = int(agg["total"])
            cells = []
            for label, key in _GATE_KEYS:
                passed = int(gc.get(key, 0))
                tag = "PASS" if total > 0 and passed == total else "FAIL"
                cells.append(f"{passed}/{total} {tag}")
            lines.append(f"| `{model_id}` | {' | '.join(cells)} |")

    lines.extend(
        [
            "",
            "## Art Presets Ranked by Style Durability",
            "",
            (
                f"| Art Preset | Cells | Mean Sharpness Retention (>={g3_min:.2f}) | "
                f"Mean Return-Gaze Cosine (>={g1_min:.2f}) |"
            ),
            "|---|---:|---:|---:|",
        ]
    )
    for preset_id, agg in sorted(
        summary["by_preset"].items(),
        key=lambda kv: kv[1]["mean_sharpness_retention"],
        reverse=True,
    ):
        lines.append(
            f"| `{preset_id}` | {int(agg.get('total', 0))} | "
            f"{agg['mean_sharpness_retention']:.4f} | {agg['mean_return_cosine']:.4f} |"
        )

    if phase_errors:
        lines.extend(["", "## Phase Errors / Warnings", ""])
        for k, v in phase_errors.items():
            lines.extend(format_error_markdown_block(str(k), str(v)))

    if mode == "local-cpu":
        lines.extend(
            [
                "",
                "> **Note:** Executed under `--mode local-cpu` (`$0.00` rehearsal). Validates manifest, "
                "5-Gate scorer, shim/module syntax, progress files, and output collection prior to GPU Window 1.",
            ]
        )

    out_path.write_text("\n".join(lines) + "\n", encoding="utf-8")


class _EvalHelpFormatter(argparse.ArgumentDefaultsHelpFormatter, argparse.RawDescriptionHelpFormatter):
    """Preserve epilog line breaks while showing default values for CLI options."""


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Charter Worlds Track B Open-Source World-Model Eval Runner",
        formatter_class=_EvalHelpFormatter,
        epilog=(
            "Modes:\n"
            "  validate-setup   Probe hardware, compile-check all runner/test modules, validate pinned SHAs\n"
            "                   and colab-window.toml [inputs].files, and emit setup.log (no GPU spend).\n"
            "  local-cpu        Run deterministic $0 offline rehearsal over eval-matrix.json to verify\n"
            "                   5-Gate scoring, progress files, eval_summary.json, report.md, and bundle_out/.\n"
            "  gpu              Execute selected model phases (Zing-0.5, Iris-5B, FlashWorld) in isolated\n"
            "                   venvs on CUDA hardware and exit non-zero on empty results or phase_errors\n"
            "                   unless --allow-partial is passed."
        ),
    )
    core_group = parser.add_argument_group("Execution & Matrix")
    core_group.add_argument(
        "--mode",
        choices=["validate-setup", "local-cpu", "gpu"],
        required=False,
        default=None,
        help="Execution mode (see Modes section below; optional when --list-cells is set).",
    )
    core_group.add_argument(
        "--matrix",
        default="eval-matrix.json",
        help="Path to the eval matrix JSON manifest (resolved relative to cwd, then bench/colab/).",
    )
    core_group.add_argument(
        "--out-dir",
        default=".",
        help="Output directory for setup.log, progress/, artifacts/, reports, and bundle_out/.",
    )
    core_group.add_argument(
        "--list-cells",
        action="store_true",
        help="Print filtered matrix cells as deterministic JSON to stdout and exit 0 with zero writes.",
    )
    core_group.add_argument(
        "--json-summary",
        action="store_true",
        help="Route human log lines to stderr and emit exactly one JSON summary object to stdout.",
    )
    core_group.add_argument(
        "--max-cells",
        type=int,
        default=0,
        help="Cap number of cells evaluated in --mode local-cpu (0 runs all cells).",
    )
    core_group.add_argument(
        "--phases",
        default="zing,iris,flashworld",
        help="Comma-separated model phases to execute in --mode gpu.",
    )
    core_group.add_argument(
        "--allow-partial",
        action="store_true",
        help="Exit 0 in --mode gpu even when phase_errors is non-empty, as long as >=1 cell succeeded.",
    )

    env_group = parser.add_argument_group("Environment & Runtime")
    env_group.add_argument(
        "--work-root",
        default="",
        help="Working root for cloned repos, venvs, shims, and weights (defaults to /content/cw_work or repo _work).",
    )
    env_group.add_argument(
        "--base-python",
        default="",
        help="Base Python interpreter used to create isolated per-model venvs (defaults to current sys.executable).",
    )
    env_group.add_argument(
        "--inherit-site-packages",
        default="",
        help="Optional site-packages directory inherited via zz_inherited_site.pth after pip install.",
    )
    env_group.add_argument(
        "--hf-home",
        default="",
        help="Optional HF_HOME cache directory exported to model subprocesses.",
    )
    env_group.add_argument(
        "--memory-fraction",
        type=float,
        default=0.86,
        help="Per-process CUDA VRAM memory fraction cap forwarded to GPU model runners.",
    )

    safety_group = parser.add_argument_group("Watchdog & Safety Controls")
    safety_group.add_argument(
        "--pilot-gate",
        action="store_true",
        help="Run a VRAM/temperature safety check after cell 1 of each phase and abort the phase on breach.",
    )
    safety_group.add_argument(
        "--pilot-only",
        action="store_true",
        help="Run only cell 1 of each enabled phase (implies pilot gate check).",
    )
    safety_group.add_argument(
        "--assert-idle-vram",
        action="store_true",
        help="Wait for nvidia-smi VRAM reclamation between phases and fail closed if polling fails or leaks persist.",
    )
    safety_group.add_argument(
        "--watchdog-script",
        default="",
        help="Optional Watchdog PowerShell script path checked before each GPU phase.",
    )
    safety_group.add_argument(
        "--watchdog-config",
        default="",
        help="Optional Watchdog config path passed with --watchdog-script.",
    )
    safety_group.add_argument(
        "--watchdog-tripped-file",
        default="",
        help="Abort any GPU phase if this Watchdog TRIPPED marker file exists.",
    )
    safety_group.add_argument(
        "--phase-file",
        default="",
        help="Optional file updated with the current phase marker for vitals_monitor.py.",
    )
    safety_group.add_argument(
        "--soft-abort-file",
        default="",
        help="Optional sentinel file watched to trigger graceful flush and stop between phases/cells.",
    )
    safety_group.add_argument(
        "--allow-unpinned-repos",
        action="store_true",
        help="Allow cloning upstream model repos without a pinned 40-char commit SHA (unsafe override).",
    )
    return parser


def main() -> int:
    parser = build_parser()
    args = parser.parse_args()

    if not args.list_cells and args.mode is None:
        parser.error("the following arguments are required: --mode")

    setup_start = time.perf_counter()
    matrix_path = Path(args.matrix)
    if not matrix_path.is_absolute():
        matrix_path = (Path.cwd() / matrix_path).resolve()
        if not matrix_path.exists():
            matrix_path = ROOT / args.matrix

    matrix = load_matrix(matrix_path)

    if args.list_cells:
        listing = list_matrix_cells(matrix, args.phases, args.max_cells)
        sys.stdout.write(json.dumps(listing, indent=2) + "\n")
        sys.stdout.flush()
        return 0

    out_dir = Path(args.out_dir).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    global _RUNNER_STDIO_STDERR
    prev_stdio_stderr = _RUNNER_STDIO_STDERR
    _RUNNER_STDIO_STDERR = bool(args.json_summary)
    real_stdout = sys.stdout
    log_ctx = contextlib.redirect_stdout(sys.stderr) if args.json_summary else contextlib.nullcontext()
    summary: dict[str, Any] = {}
    exit_code = 0

    try:
        with log_ctx:
            hw = detect_hardware(args.mode)

            if args.mode == "validate-setup":
                # Verify helper modules (and CPU test suite) parse cleanly on Python 3.11+ before any GPU spend
                for mod_file in (*_RUNNER_MODULES, "test_bench_cpu.py"):
                    p = ROOT / mod_file
                    if not p.exists():
                        raise FileNotFoundError(f"Missing required runner module: {p}")
                    compile(p.read_text(encoding="utf-8"), str(p), "exec")

                toml_path = ROOT / "colab-window.toml"
                colab_inputs: list[str] = []
                if toml_path.exists():
                    colab_inputs = validate_colab_window_inputs(
                        toml_path,
                        ROOT,
                        (*_RUNNER_MODULES, "run_eval.py", "eval-matrix.json"),
                    )

                for repo_url, repo_sha in PINNED_REPO_COMMITS.items():
                    _validate_commit_sha(repo_sha)
                for m in matrix["models"]:
                    if m.get("githubCommit"):
                        _validate_commit_sha(str(m["githubCommit"]))

                setup_info = {
                    "validated_at": datetime.now(timezone.utc).isoformat(),
                    "python": platform.python_version(),
                    "device": hw.device,
                    "gpu_name": hw.gpu_name,
                    "compute_capability": hw.compute_capability,
                    "vram_gib": hw.vram_gib,
                    "precision_mode": hw.precision_mode,
                    "skip_cutlass_source_compile": hw.skip_cutlass_source_compile,
                    "zing_attn_flags": hw.zing_attn_flags,
                    "pinned_repo_commits": dict(PINNED_REPO_COMMITS),
                    "colab_window_inputs": colab_inputs,
                    "matrix_cells": len(matrix["cells"]),
                    "models": [
                        {"id": m["id"], "hfRepo": m["hfRepo"], "license": m["license"]}
                        for m in matrix["models"]
                    ],
                }
                setup_log_path = out_dir / "setup.log"
                setup_log_path.write_text(json.dumps(setup_info, indent=2) + "\n", encoding="utf-8")
                bundle_out = out_dir / "bundle_out"
                bundle_out.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(setup_log_path, bundle_out / "setup.log")
                print(
                    f"[validate-setup] OK: {hw.gpu_name} ({hw.precision_mode}), {len(matrix['cells'])} cells ready",
                    flush=True,
                )
                if args.json_summary:
                    json_payload = dict(setup_info)
                    json_payload["output_dir"] = str(out_dir)
                    json_payload["exit_code"] = 0
                    real_stdout.write(json.dumps(json_payload, indent=2) + "\n")
                    real_stdout.flush()
                return 0

            progress_dir = out_dir / "progress"
            artifacts_dir = out_dir / "artifacts"
            keyframes_dir = artifacts_dir / "keyframes"
            for d in (progress_dir, artifacts_dir, keyframes_dir):
                d.mkdir(parents=True, exist_ok=True)

            models_by_id = {m["id"]: m for m in matrix["models"]}
            thresholds = matrix["rubricThresholds"]
            setup_seconds = time.perf_counter() - setup_start
            phase_errors: dict[str, str] = {}

            if args.mode == "local-cpu":
                cells = matrix["cells"][: args.max_cells] if args.max_cells > 0 else matrix["cells"]
                results: list[dict[str, Any]] = []
                for idx, cell in enumerate(cells, start=1):
                    rec = run_local_cpu_cell(cell, models_by_id[cell["modelId"]], thresholds, hw, setup_seconds)
                    results.append(rec)
                    (progress_dir / f"cell_{idx:03d}_{cell['cellId']}.json").write_text(
                        json.dumps({"index": idx, "total": len(cells), "cellId": cell["cellId"], "passed": rec["gates"]["all_gates_passed"]}) + "\n",
                        encoding="utf-8",
                    )
                (keyframes_dir / ".gitkeep").write_text("", encoding="utf-8")
            else:
                results, phase_errors = run_gpu_phases(
                    matrix, matrix_path, hw, setup_seconds, artifacts_dir, progress_dir, args=args, out_dir=out_dir
                )

            jsonl_path = out_dir / "cell_results.jsonl"
            with jsonl_path.open("w", encoding="utf-8") as jfh:
                for rec in results:
                    jfh.write(json.dumps(rec) + "\n")

            phase_errors_path = out_dir / "phase_errors.json"
            phase_errors_path.write_text(json.dumps(phase_errors, indent=2) + "\n", encoding="utf-8")

            by_model: dict[str, Any] = {}
            for m in matrix["models"]:
                mid = m["id"]
                sub = [r for r in results if r["modelId"] == mid]
                if not sub:
                    continue
                fps_vals = [float(r["metrics"]["effective_fps"]) for r in sub if r["metrics"].get("effective_fps") is not None]
                ttff_vals = [float(r["metrics"]["ttff_ms"]) for r in sub if r["metrics"].get("ttff_ms") is not None]
                setup_vals = [float(r["metrics"]["setup_seconds"]) for r in sub if r["metrics"].get("setup_seconds") is not None]
                cos_vals = [float(r["metrics"]["return_gaze_cosine"]) for r in sub if r["metrics"].get("return_gaze_cosine") is not None]
                dir_vals = [float(r["metrics"]["action_directions_verified"]) for r in sub if r["metrics"].get("action_directions_verified") is not None]
                sharp_vals = [float(r["metrics"]["sharpness_retention_ratio"]) for r in sub if r["metrics"].get("sharpness_retention_ratio") is not None]
                vram_vals = [float(r["metrics"]["peak_vram_gib"]) for r in sub if r["metrics"].get("peak_vram_gib") is not None]
                passed_count = sum(1 for r in sub if r["gates"]["all_gates_passed"])
                gate_counts = {
                    gate_key: sum(1 for r in sub if r.get("gates", {}).get(gate_key))
                    for _label, gate_key in _GATE_KEYS
                }
                by_model[mid] = {
                    "total": len(sub),
                    "passed": passed_count,
                    "status": "PASS" if len(sub) > 0 and passed_count == len(sub) else "FAIL",
                    "mean_fps": round(sum(fps_vals) / len(fps_vals), 2) if fps_vals else 0.0,
                    "mean_ttff_ms": round(sum(ttff_vals) / len(ttff_vals), 1) if ttff_vals else None,
                    "mean_setup_seconds": round(sum(setup_vals) / len(setup_vals), 2) if setup_vals else None,
                    "mean_return_cosine": round(sum(cos_vals) / len(cos_vals), 4) if cos_vals else 0.0,
                    "mean_action_dirs": round(sum(dir_vals) / len(dir_vals), 2) if dir_vals else 0.0,
                    "mean_sharpness_retention": round(sum(sharp_vals) / len(sharp_vals), 4) if sharp_vals else 0.0,
                    "max_peak_vram_gib": round(max(vram_vals), 2) if vram_vals else None,
                    "gate_counts": gate_counts,
                }

            by_preset: dict[str, Any] = {}
            for pid in sorted({r["artPresetId"] for r in results}):
                sub = [r for r in results if r["artPresetId"] == pid]
                sharp_vals = [float(r["metrics"]["sharpness_retention_ratio"]) for r in sub if r["metrics"].get("sharpness_retention_ratio") is not None]
                cos_vals = [float(r["metrics"]["return_gaze_cosine"]) for r in sub if r["metrics"].get("return_gaze_cosine") is not None]
                by_preset[pid] = {
                    "total": len(sub),
                    "mean_sharpness_retention": round(sum(sharp_vals) / len(sharp_vals), 4) if sharp_vals else 0.0,
                    "mean_return_cosine": round(sum(cos_vals) / len(cos_vals), 4) if cos_vals else 0.0,
                }

            summary = {
                "schema_version": "1.0.0",
                "mode": args.mode,
                "executed_at": datetime.now(timezone.utc).isoformat(),
                "hardware": {
                    "device": hw.device,
                    "gpu_name": hw.gpu_name,
                    "compute_capability": hw.compute_capability,
                    "vram_gib": hw.vram_gib,
                    "precision_mode": hw.precision_mode,
                },
                "total_cells": len(results),
                "passed_cells": sum(1 for r in results if r["gates"]["all_gates_passed"]),
                "rubric_thresholds": dict(thresholds),
                "by_model": by_model,
                "by_preset": by_preset,
                "phase_errors": phase_errors,
            }

            summary_path = out_dir / "eval_summary.json"
            summary_path.write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
            report_path = out_dir / "report.md"
            write_markdown_report(report_path, args.mode, hw, summary, results, phase_errors, thresholds=thresholds)

            # Pack all outputs + keyframe strips into a single collected directory (`bundle_out`) so
            # colab-runner downloads them in one pass with minimal cleanup_reserve overhead.
            bundle_out = out_dir / "bundle_out"
            if bundle_out.exists():
                shutil.rmtree(bundle_out)
            bundle_out.mkdir(parents=True, exist_ok=True)
            for fname in ("eval_summary.json", "cell_results.jsonl", "report.md", "setup.log", "phase_errors.json"):
                src = out_dir / fname
                if src.exists():
                    shutil.copyfile(src, bundle_out / fname)
            if keyframes_dir.exists():
                shutil.copytree(keyframes_dir, bundle_out / "keyframes", dirs_exist_ok=True)

            print(
                f"[run_eval] Complete ({args.mode}): {summary['passed_cells']}/{summary['total_cells']} cells passed "
                f"(phase_errors={len(phase_errors)}) -> {summary_path.name}, bundle_out/",
                flush=True,
            )
            exit_code = _compute_run_exit_code(args.mode, len(results), phase_errors, args.allow_partial)
    finally:
        _RUNNER_STDIO_STDERR = prev_stdio_stderr

    if args.json_summary:
        json_payload = dict(summary)
        json_payload["output_dir"] = str(out_dir)
        json_payload["exit_code"] = exit_code
        real_stdout.write(json.dumps(json_payload, indent=2) + "\n")
        real_stdout.flush()
    return exit_code


if __name__ == "__main__":
    raise SystemExit(main())
