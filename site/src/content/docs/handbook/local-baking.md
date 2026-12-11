---
title: Local Apache-2.0 Room Baking
description: Commercial-safe 3DGS room baking with facebook/map-anything-apache, optional BSD-3 pycolmap global bundle adjustment, 3-step --max-splats capping, ArthurBrussee/brush v0.3.0, pure-TS COLMAP pose-health gating, and 14x SH0 .spz v3 compaction in Charter Worlds v0.8.0.
sidebar:
  order: 3
---

Charter Worlds `v0.8.0` provides a **CLI-only, 100% commercial-safe Apache-2.0 local room baking workflow** that turns a short handheld video clip or multi-view photo folder into a walkable SH0 `.spz` v3 room with `captureEnvelope` metadata and a pre-computed 10 cm `WalkGrid` on a single modern GPU — with **zero** non-commercial weights and **zero** HTTP execution surface inside Studio.

Both rooms in the live **[Dual-360° Interactive Demo](../../demo/)** (`cloister-courtyard.spz` at `140,564` Gaussians / `2.33 MB` and `chapel-nave.spz` at `149,996` Gaussians / `2.51 MB`) were baked directly with this shipped CLI command (`charter-worlds bake --preset balanced-10k --max-splats 150000`).

## The Commercial-Safe Apache-2.0 Toolchain

| Stage | Tool & License | Role | Measured RTX 5090 Reference (32–36 frames) |
|---|---|---|---|
| **1. Frame Extraction** *(optional)* | `ffmpeg` | Extracts up to `32` evenly spaced frames from `.mp4` / `.mov` / `.mkv` / `.webm` | `< 1 s` |
| **2. Pose & Sparse Geometry** | [`facebook/map-anything-apache`](https://huggingface.co/facebook/map-anything-apache) (**Apache-2.0**) + optional [`pycolmap`](https://github.com/colmap/colmap) (**BSD-3-Clause**) | Metric-scale camera poses + full-resolution COLMAP binary export (`memory_efficient_inference=True`), automatically refined by pose-initialized triangulation + 2-pass Ceres global bundle adjustment when `pycolmap` is installed | `~6.4 s` · `12.6 GiB` peak VRAM (`1.74–2.56 cm` 360° ATE with `pycolmap` BA) |
| **3. Pose-Health Gate & Seed Cap** | `charter-worlds inspect colmap` + `colmap-parser.ts` (**MIT**, pure TS) | Verifies parallax baseline, inward-ray collapse ratio, focal sanity, and `captureEnvelope`; when `--max-splats <N>` is set, deterministically subsamples `points3D.{bin,txt}` to `0.60×` of `N` | `< 0.05 s` · `$0` CPU |
| **4. 3DGS Optimization** | [`ArthurBrussee/brush`](https://github.com/ArthurBrussee/brush) `v0.3.0` (**Apache-2.0**) | Headless Vulkan/wgpu 3DGS training (`--sh-degree 0 --export-every <steps>` with optional `--max-splats <N>`, omitting `--with-viewer`) | `~43 s` (`fast-5k`, `28.32 dB` PSNR) · `~90 s` (`balanced-10k`, `28.49 dB` PSNR) |
| **5. Streaming Compaction** | `splat-stream-ingest.ts` (**MIT**) | Progressive-slab streaming `.ply` -> RUB `.spz` v3 (`13.73x` / `~14x` smaller), post-Brush `--max-splats` opacity decimation clamp, `captureEnvelope` + 10 cm `WalkGrid` | `< 0.5 s` · `2.3–2.9 MiB` `.spz` v3 |

Every baked room is automatically stamped with `license: "Apache-2.0"` and `commercialUseAllowed: true`, so `export player --commercial-only`, `export engine --commercial-only`, and `bundle export --commercial-only` pass cleanly with zero non-commercial blockers.

> **Important:** Always use `facebook/map-anything-apache` (Apache-2.0) — **never** the non-commercial `facebook/map-anything` (CC-BY-NC-4.0) checkpoint. `charter-worlds bake` hard-locks the model ID to `facebook/map-anything-apache` (`--apache`).

---

## Step 1: Verify Your Local Toolchain (`doctor --bake`)

Check that `python` (with `mapanything` + CUDA; install `pycolmap>=4.2` alongside it for automatic 360° global bundle adjustment), `brush` (`brush_app`), and optional `ffmpeg` are discoverable on `PATH` (or via `CHARTER_BAKE_PYTHON`, `CHARTER_BAKE_BRUSH`, `CHARTER_BAKE_FFMPEG`):

```bash
charter-worlds doctor --bake
charter-worlds doctor --bake --json
```

`doctor --bake` checks binary allowlists, probes `mapanything` and `torch.cuda.is_available()` inside a strictly stripped child environment (`PYTHONNOUSERSITE=1`, zero tokens/secrets inherited), and prints actionable installation hints for any missing tool.

---

## Step 2: Inspect COLMAP Poses Before Baking (`inspect colmap`)

Whether your sparse COLMAP reconstruction came from `facebook/map-anything-apache`, COLMAP SfM, or RealityCapture, run the pure-TypeScript pose-health gate before committing GPU time:

```bash
charter-worlds inspect colmap ./my-scan/sparse/0
charter-worlds inspect colmap ./my-scan/sparse/0 --json
```

`inspect colmap` checks four calibrated geometric invariants directly against `cameras.{bin,txt}`, `images.{bin,txt}`, and `points3D.{bin,txt}`:

1. **Parallax Baseline (`camSpan / coreExtent >= 0.03`):** Flags static tripod rotations or degenerate translation baselines (`LOW_PARALLAX_BASELINE`).
2. **Euclidean Inward-Ray Collapse (`OPPOSITE_VIEW_COLLAPSE`, blocking `< 0.55`):** Computes the robust 20th–80th percentile IQR core center `p_core` of `points3D` (immune to outdoor sky/tree outliers), finds opposing camera pairs (`dot(f_i, f_j) < -0.5`) both looking inward toward `p_core` (`cos > 0.35`), and compares pairwise camera separation `maxPairDist / (d_i + d_j)`. Outward nodal 360° panoramas produce zero false positives because their rays point outward, whereas collapsed opposite-side reconstructions register `~0.23` and halt cleanly before wasting a Brush pass.
3. **Focal-Length Sanity:** Flags unstable focal dispersion (`IQR / median > 15%`, `FOCAL_IQR_UNSTABLE`) or implausible horizontal FOV outside `[20°, 125°]` (`FOCAL_FOV_OUT_OF_RANGE`).
4. **Capture Envelope Derivation:** Classifies the camera trajectory as `front-hemisphere` (with tight `arcBoundsRub` + `maxYawDeviationDeg` for oriented frustum-fan `WalkGrid` extraction) or `360-room`, and records `camera0Pose` so you can spawn cleanly at Camera 0.

---

## Step 3: Bake a Room Directly Into Your Project (`bake`)

Preview the exact planned Apache-2.0 command lines first with `--dry-run --json` (`$0`, zero subprocesses):

```bash
charter-worlds bake ./clip.mp4 --room chapel-nave --data-dir ./my-world --preset balanced-10k --max-splats 150000 --dry-run --json
```

Run the full local pipeline on a folder of sharp frames (`.png` / `.jpg` / `.webp`) or a short video clip (`.mp4` / `.mov` / `.mkv` / `.webm`):

```bash
# Default fast preset (~50 s total on RTX 5090, 5,000 Brush SH0 steps)
charter-worlds bake ./chapel-frames/ --room chapel-nave --data-dir ./my-world

# Balanced web-budgeted 360° room (~90 s on RTX 5090, 10,000 steps, capped strictly to 150k splats)
charter-worlds bake ./clip.mp4 --room chapel-nave --project cloister-chapel-demo --data-dir ./my-world --preset balanced-10k --max-splats 150000
```

### 3-Step `--max-splats <N>` Budget & Optional `pycolmap` Global BA

When baking rooms targeted at 60 FPS WebGL2 delivery (`--max-splats 150000`, valid range `1,000..1,000,000`), `charter-worlds bake` enforces the budget across three coordinated stages:

1. **`0.60×` COLMAP Seed Subsampling:** Deterministically subsamples `sparse/0/points3D.{bin,txt}` to at most `60%` of `--max-splats` before Brush starts, preserving ~`40%` MCMC split headroom on Brush `v0.3.0`.
2. **Native Brush `--max-splats <N>`:** Passes `--max-splats <N>` alongside `--sh-degree 0` and `--export-every <steps>` in headless mode (omitting the boolean `--with-viewer` flag).
3. **Post-Brush Opacity Clamp:** Streams `room.ply` through `ingestSplatStream()` into canonical RUB `.spz` v3, clamping any residual overshoot by `O(N)` opacity decimation so the saved `.spz` never exceeds `N` Gaussians.

If `pycolmap` (BSD-3-Clause) is installed in the bake Python environment, `MAPANYTHING_APACHE_DRIVER_PY` automatically runs pose-initialized triangulation + 2-pass global Ceres bundle adjustment after MapAnything inference (reducing 360° loop drift from `27–31 cm` down to `1.74–2.56 cm` ATE) and falls back cleanly to raw MapAnything COLMAP binaries when `pycolmap` is absent. On any subprocess failure, `BAKE_SUBPROCESS_FAILED` surfaces the last 3 stderr lines for fast local diagnosis.

---

## Capture Trajectory Guidance: Arcs vs. 360° Rooms

Single-pass feedforward pose estimators like `MapAnything-Apache` rely on **visual overlap between adjacent views**:

- **Front-Hemisphere Arcs (`24–32` frames):** Walk smoothly along a `30°–180°` arc or forward corridor sweep while keeping shared architectural landmarks in view. Passes `inspect colmap` cleanly (`front-hemisphere` `captureEnvelope`) and pairs seamlessly with Charter Worlds' oriented frustum-fan `WalkGrid` and Studio soft yaw cone lock.
- **Full `360-room` Interiors (`32–36` frames + `pycolmap` BA):** Walk a smooth perimeter ring facing inward/across the room with wide overlapping views (`~22 mm` equivalent lens, `>= 50%` visual overlap between consecutive frames) and install `pycolmap` for automatic 2-pass Ceres loop closure (`1.74–2.56 cm` ATE). Avoid circling tightly around an opaque center pillar with no shared landmarks across opposite walls, which `inspect colmap` flags as `OPPOSITE_VIEW_COLLAPSE`.

---

## Why `--sh-degree 0` + `.spz` v3 Yields ~14× Compression

Standard 3DGS exporters default to Spherical Harmonics degree 3 (`f_rest_0` through `f_rest_44` — `45` extra `float32` coefficients per Gaussian = `180` extra bytes per splat, over `75%` of an uncompressed `.ply` file).

- Charter Worlds' WebGL2 renderer and multi-engine baker operate strictly at **SH0** (diffuse base color + exposure/tint grading + depth fog), so `f_rest_*` bands are never rendered in the Web Player or Studio.
- Training Brush directly with `--sh-degree 0` speeds up optimization, suppresses view-dependent floater noise, and avoids writing unused `f_rest_*` floats.
- Streaming ingestion (`src/server/splat-stream-ingest.ts`) strips any residual `f_rest_*` properties on the fly (even from third-party SH3 `.ply` uploads up to `256 MiB`), normalizes `RDF -> RUB` (`C = diag(1, -1, -1)`), and encodes quantized Niantic `.spz` v3 — reducing a typical `~39.4 MiB` Brush `.ply` down to **`~2.3–2.9 MiB` `.spz` v3 (`~14×` compression)** ready for instant Web Player delivery and 1-click engine export.
