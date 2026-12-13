---
title: Local RTX & Colab Apache-2.0 Room Baking
description: Capture field guide, CLI-only Apache-2.0 room baking with facebook/map-anything-apache, pycolmap global BA, 3-step --max-splats budgeting, Brush v0.3.0 SH0 .spz v3 compaction, and Google Colab Compute Units (T4 fp16 & 2x T4 batch sharding).
---

Charter Worlds includes a **CLI-only, 100% commercial-safe Apache-2.0 baking pipeline** that turns a handheld video clip or folder of photos into a walkable SH0 `.spz` v3 room with `captureEnvelope` metadata and a pre-computed 10 cm `WalkGrid` — running either on your **local NVIDIA/Vulkan GPU** or on **Google Colab Compute Units** (`T4` `fp16` / `L4` / `A100` / `2× T4` horizontal town batching) via `@mcptoolshop/colab-compute`.

> **Hard Isolation Guarantee:** Both `src/server/bake-runner.ts` and `src/server/colab-bake.ts` are imported **exclusively** by `src/server/cli.ts` — never by the Studio HTTP server or the standalone Web Player. No browser request can ever trigger local subprocesses or spend cloud Compute Units.

Both full 360° rooms in the live **[Chapel Threshold Showcase](../../demo/)** (`cloister-courtyard.spz` at `140,564` Gaussians / `2.33 MiB` and `chapel-nave.spz` at `149,996` Gaussians / `2.51 MiB`) were baked directly with this CLI (`charter-worlds bake --preset balanced-10k --max-splats 150000`).

---

## The Commercial-Safe Apache-2.0 Toolchain

| Stage | Tool & License | Role | Measured RTX 5090 Reference (32–36 frames) |
| :--- | :--- | :--- | :--- |
| **1. Frame Extraction** *(optional)* | `ffmpeg` | Extracts up to `32` evenly spaced frames from `.mp4`, `.mov`, `.mkv`, or `.webm` | `< 1 s` |
| **2. Pose & Sparse Geometry** | [`facebook/map-anything-apache`](https://huggingface.co/facebook/map-anything-apache) (**Apache-2.0**) + optional [`pycolmap`](https://github.com/colmap/colmap) (**BSD-3-Clause**) | Metric-scale camera poses + full-resolution COLMAP binary export (`memory_efficient_inference=True`), refined automatically by pose-initialized triangulation + 2-pass Ceres global bundle adjustment when `pycolmap` is installed | `~6.4 s` · `12.6 GiB` peak VRAM (`1.74–2.56 cm` 360° ATE with `pycolmap` BA) |
| **3. Pose-Health Gate & Seed Cap** | `charter-worlds inspect colmap` + `colmap-parser.ts` (**MIT**, pure TS) | Verifies parallax baseline, inward-ray collapse ratio, focal sanity, and `captureEnvelope`; subsamples `points3D.{bin,txt}` to `0.60×` of `--max-splats` | `< 0.05 s` · `$0` CPU |
| **4. 3DGS Optimization** | [`ArthurBrussee/brush`](https://github.com/ArthurBrussee/brush) `v0.3.0` (**Apache-2.0**) | Headless Vulkan/wgpu 3DGS training (`--sh-degree 0 --export-every <steps>` with optional `--max-splats <N>`, omitting `--with-viewer`) | `~43 s` (`fast-5k`, `28.32 dB` PSNR) · `~90 s` (`balanced-10k`, `28.49 dB` PSNR) |
| **5. Streaming Compaction** | `splat-stream-ingest.ts` (**MIT**) | Progressive-slab streaming `.ply` → RUB `.spz` v3 (`~14×` smaller), post-Brush opacity clamp, `captureEnvelope` + 10 cm `WalkGrid` | `< 0.5 s` · `2.3–2.9 MiB` `.spz` v3 |

Every baked room is automatically stamped `license: "Apache-2.0"` and `commercialUseAllowed: true`, passing `export player --commercial-only`, `export engine --commercial-only`, and `bundle export --commercial-only` cleanly.

> **Important License Lock:** Always use `facebook/map-anything-apache` (**Apache-2.0**) — never the non-commercial `facebook/map-anything` (`CC-BY-NC-4.0`) checkpoint. `charter-worlds bake` hard-locks the model ID to `facebook/map-anything-apache`.

---

## Capture Trajectory Field Guide

Single-pass feedforward pose estimators rely on **visual overlap between consecutive views**. Choose your trajectory before filming:

| Capture Style | Frame Count | Lens & Movement Pattern | Best Use Case | Expected `captureEnvelope` |
| :--- | :--- | :--- | :--- | :--- |
| **`front-hemisphere` Arc** | `24–32` frames | Walk smoothly along a `30°–180°` arc or forward corridor sweep, keeping shared architectural landmarks in view across consecutive frames | Alcoves, facades, shrines, hallways, quick exterior vistas | `front-hemisphere` (enables oriented frustum-fan `WalkGrid` & soft yaw cone lock) |
| **`360-room` Perimeter Ring** | `32–36` frames (+ `pycolmap` BA) | Walk a smooth perimeter ring facing inward/across the room with a wide lens (`~22 mm` equivalent) and `>= 50%` overlap between adjacent frames; close the loop cleanly | Full walk-around courtyards, taverns, chapels, town squares | `360-room` (`1.74–2.56 cm` ATE with `pycolmap` 2-pass Ceres BA) |

**Capture pitfalls to avoid:**
- **Pure tripod rotation (zero translation):** Produces zero metric depth baseline and triggers `LOW_PARALLAX_BASELINE`. Always translate laterally between shots.
- **Tight orbit around an opaque center pillar:** Opposite walls share zero visual features, causing inward-ray foldover (`OPPOSITE_VIEW_COLLAPSE`). Step back so opposite walls remain visible across transition frames.
- **Heavy motion blur or auto-exposure flicker:** Lock shutter speed and exposure where possible; shoot steady slow pans or crisp still photos.

---

## Step 1: Check Your Toolchain (`doctor --bake`)

Verify local binaries or Colab readiness before committing GPU time:

```bash
# Check local Python (mapanything + CUDA + optional pycolmap), Brush v0.3.0, and ffmpeg
charter-worlds doctor --bake
charter-worlds doctor --bake --json

# Check Google Colab Compute Units balance, card chain, dtype, and pool ceiling
charter-worlds doctor --bake --colab
charter-worlds doctor --bake --colab --colab-gpu L4,T4 --json
```

Local `doctor --bake` probes executable basename allowlists, `mapanything`, and `torch.cuda.is_available()` inside a stripped child environment (`PYTHONNOUSERSITE=1`, zero ambient tokens inherited). Override executable paths when using virtual environments via `CHARTER_BAKE_PYTHON`, `CHARTER_BAKE_BRUSH`, and `CHARTER_BAKE_FFMPEG`.

---

## Step 2: Gate Sparse Poses Before GPU Training (`inspect colmap`)

Whether your sparse COLMAP folder came from `facebook/map-anything-apache`, COLMAP SfM, or RealityCapture, validate pose geometry on CPU in `< 50 ms`:

```bash
charter-worlds inspect colmap ./my-scan/sparse/0
charter-worlds inspect colmap ./my-scan/sparse/0 --json
```

`inspect colmap` verifies **four geometric invariants** directly against `cameras.{bin,txt}`, `images.{bin,txt}`, and `points3D.{bin,txt}`:

1. **Parallax Baseline (`camSpan / coreExtent >= 0.03`):** Flags static tripod spins or degenerate baselines (`LOW_PARALLAX_BASELINE`).
2. **Euclidean Inward-Ray Collapse (`OPPOSITE_VIEW_COLLAPSE`, blocking `< 0.55`):** Computes the robust 20th–80th percentile IQR core center `p_core` of `points3D` (immune to outdoor sky/tree outliers), pairs opposing inward-facing cameras (`dot(f_i, f_j) < -0.5`, `cos > 0.35`), and tests `maxPairDist / (d_i + d_j)`. Outward nodal panoramas yield zero false positives; folded reconstructions score `~0.23` and halt cleanly before Brush runs (override explicitly only with `--force-collapse`).
3. **Focal-Length Sanity:** Flags unstable focal dispersion (`IQR / median > 15%`, `FOCAL_IQR_UNSTABLE`) or implausible horizontal FOV outside `[20°, 125°]` (`FOCAL_FOV_OUT_OF_RANGE`).
4. **Capture Envelope Derivation:** Classifies the trajectory as `front-hemisphere` (with `arcBoundsRub` and `maxYawDeviationDeg`) or `360-room`, and extracts `camera0Pose` for clean first-frame spawn alignment.

---

## Step 3: Local RTX Baking & 3-Step `--max-splats`

Always preview the exact planned commands with `--dry-run --json` (`$0`, zero subprocesses):

```bash
charter-worlds bake ./clip.mp4 --room chapel-nave --data-dir ./my-world --preset balanced-10k --max-splats 150000 --dry-run --json
```

Then run the local bake:

```bash
# Fast preview preset (~43-50 s on RTX 5090, 5,000 Brush SH0 steps)
charter-worlds bake ./chapel-frames/ --room chapel-nave --data-dir ./my-world

# Balanced 60 FPS WebGL2 budget (~90 s on RTX 5090, 10,000 steps, capped strictly to 150k splats)
charter-worlds bake ./clip.mp4 --room chapel-nave --project cloister-chapel-demo --data-dir ./my-world --preset balanced-10k --max-splats 150000
```

### How the 3-Step `--max-splats <N>` Budget Works

Valid range: `1,000` to `1,000,000` Gaussians (`150,000` is the sweet spot for 60 FPS HiDPI WebGL2):

1. **`0.60×` COLMAP Seed Subsampling:** Deterministically subsamples `sparse/0/points3D.{bin,txt}` to at most `60%` of `N`, leaving `~40%` MCMC densification headroom for Brush `v0.3.0`.
2. **Native Brush `--max-splats <N>`:** Runs Brush headless with `--sh-degree 0 --export-every <steps> --max-splats <N>`.
3. **Post-Brush Opacity Clamp:** Streams `room.ply` through `ingestSplatStream()` into RUB `.spz` v3, applying `O(N)` opacity decimation so the final `.spz` strictly satisfies `gaussianCount <= N`.

### Why `--sh-degree 0` + `.spz` v3 Gives ~14× Compression

Standard 3DGS exporters write 45 extra `float32` higher-order Spherical Harmonics (`f_rest_0..44` = `180` extra bytes per Gaussian, over `75%` of raw `.ply` size). Charter Worlds renders and exports strictly at **SH0** (diffuse color + live exposure/tint grading + exponential depth fog). Training with `--sh-degree 0` and streaming into quantized `.spz` v3 shrinks a typical `~39.4 MiB` `.ply` down to **`~2.3–2.9 MiB`** (`~14×` smaller) with zero visual loss in the Web Player or game engine packs.

---

## Step 4: Baking on Google Colab Compute Units (`bake --colab`)

No local RTX GPU? Offload the exact same Apache-2.0 MapAnything + `pycolmap` BA + Brush v0.3.0 pipeline onto **Google Colab Compute Units** via `@mcptoolshop/colab-compute`, with strict budget caps and guaranteed `finally` VM teardown:

### Single-Room Colab Bake (`T4` `fp16` Default)

```bash
# 1. Verify Colab authentication, balance, and card availability
charter-worlds doctor --bake --colab

# 2. Dry-run first ($0 CU) to inspect the GPU chain, dtype, and budget cap
charter-worlds bake ./chapel-frames/ --room chapel-nave --data-dir ./my-world --preset balanced-10k --max-splats 150000 --colab --dry-run --json

# 3. Run on Colab T4 (fp16) with a hard 5.0 CU cap and 1-hour wall-clock ceiling
charter-worlds bake ./chapel-frames/ --room chapel-nave --data-dir ./my-world --preset balanced-10k --max-splats 150000 --colab --colab-gpu T4 --colab-cap 5.0
```

### Multi-Room Town Batch Sharding (`2× T4` Workers)

Bake multiple rooms in parallel across horizontal Colab workers by passing repeatable `--batch <roomId=framesDir>` pairs:

```bash
charter-worlds bake --project my-town --data-dir ./my-world \
  --colab --colab-gpu T4 --colab-workers 2 --colab-cap 8.0 \
  --preset balanced-10k --max-splats 150000 \
  --batch cloister-courtyard=./captures/courtyard \
  --batch chapel-nave=./captures/nave \
  --batch vestry-hall=./captures/vestry
```

### Complete `--colab-*` Flag Reference

| Flag | Default | Description & Safety Behavior |
| :--- | :--- | :--- |
| `--colab` | off | Routes `bake` or `doctor --bake` through `@mcptoolshop/colab-compute` instead of local binaries |
| `--colab-gpu <chain>` | `T4` | Fallback card preference chain: `T4`, `auto` (`T4,L4`), `L4,T4`, `A100`, or `G4`. Automatically selects `fp16` on `T4` (Turing has no native `bf16`) and `bf16` on `L4`/`A100`/`G4` |
| `--colab-shape <shape>` | `standard` | VM memory shape (`standard` or `high-mem`); auto-guarded so unsupported cards (`L4`/`G4`) do not fail launch |
| `--colab-cap <cu>` | `5.0` | Hard aggregate Compute Unit budget cap; halts cleanly if balance is below `1.0 CU` minimum or projected spend exceeds cap |
| `--colab-max-rate <r>` | none | Optional launch-time ceiling on `CU/hr` burn rate (refuses launch if chosen GPU exceeds rate) |
| `--colab-wall-s <sec>` | `3600` | Hard wall-clock limit in seconds; aborts and tears down VM if exceeded |
| `--colab-workers <n>` | `1` | Horizontal Colab workers for `--batch` town baking (`1–2` on `T4`); automatically degrades gracefully to `1` worker if Colab returns HTTP `412` concurrency ceiling |
| `--colab-session <name>` | `cw-bake` | Session name or prefix for Colab runtime tracking |
| `--batch <room=dir>` | none | Repeatable `roomId=framesDir` mapping for multi-room town baking |

> **Guaranteed `finally` VM Teardown:** Every Colab bake wraps remote execution in a `try / finally` session manager (`stopOnExit: true`) that terminates assigned Colab runtimes on completion, error, budget ceiling, or `SIGINT`, so idle VMs never silently drain Compute Units.

---

## Troubleshooting Baking Issues

| Symptom / Error Code | Cause | Fix |
| :--- | :--- | :--- |
| `OPPOSITE_VIEW_COLLAPSE` (`BAKE_COLMAP_COLLAPSE`, exit `1`) | Opposite walls lack shared landmarks or inward rays folded together | Re-capture with wider lens (`~22 mm`), `>= 50%` overlap, and clear cross-room sightlines; install `pycolmap` for global BA; or override explicitly with `--force-collapse` only to inspect |
| `LOW_PARALLAX_BASELINE` warning | Camera rotated in place with `< 3%` translation span | Move physically along an arc or perimeter ring rather than pivoting on one spot |
| `FOCAL_IQR_UNSTABLE` / `FOCAL_FOV_OUT_OF_RANGE` | Zoom changed mid-capture or extreme fisheye distortion | Lock focal length / disable digital zoom and lens switching on phones |
| `BAKE_SUBPROCESS_FAILED` (exit `2`) | Missing CUDA driver, VRAM OOM, or Brush binary error (last 3 stderr lines printed) | Run `charter-worlds doctor --bake`; lower `--max-splats` (e.g. `120000`) or offload with `--colab --colab-gpu T4` |
| `360°` room walls look doubled or drifted | Baked without `pycolmap` global bundle adjustment | Install `pycolmap>=4.2` in the bake Python environment; `bake` auto-detects it and runs 2-pass Ceres BA (`1.74–2.56 cm` ATE) |
| Colab `412` on `--colab-workers 2` | Account concurrency limit hit for second VM | Handled automatically — `ColabShardPool` degrades to `1` worker and completes remaining rooms sequentially under the same `--colab-cap` |
