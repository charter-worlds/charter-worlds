---
title: Local Apache-2.0 Room Baking
description: Sub-60 second commercial-safe 3DGS room baking with facebook/map-anything-apache, ArthurBrussee/brush v0.3.0, pure-TS COLMAP pose-health gating (inspect colmap), and streaming 14x SH0 .spz v3 compaction in Charter Worlds v0.7.0.
sidebar:
  order: 3
---

Charter Worlds `v0.7.0` adds a **CLI-only, 100% Apache-2.0 local room baking workflow** that turns a short handheld phone clip or multi-view photo folder into a commercial-safe, walkable SH0 `.spz` v3 room with `captureEnvelope` metadata and a pre-computed 10 cm `WalkGrid` in under 60 seconds on a single modern GPU — with **zero** non-commercial weights and **zero** HTTP execution surface inside Studio.

## The Commercial-Safe Apache-2.0 Toolchain

| Stage | Tool & License | Role | Measured RTX 5090 Reference (32 frames) |
|---|---|---|---|
| **1. Frame Extraction** *(optional)* | `ffmpeg` | Extracts up to `32` evenly spaced frames from `.mp4` / `.mov` / `.mkv` / `.webm` | `< 1 s` |
| **2. Pose & Sparse Geometry** | [`facebook/map-anything-apache`](https://huggingface.co/facebook/map-anything-apache) (**Apache-2.0**) | Metric-scale camera poses + sparse `points3D` in COLMAP format (`memory_efficient_inference=True`) | `~6.4 s` · `12.6 GiB` peak VRAM |
| **3. Pose-Health Gate** | `charter-worlds inspect colmap` (**MIT**, pure TS) | Verifies parallax baseline, inward-ray collapse ratio, focal sanity, and `captureEnvelope` before GPU spend | `< 0.05 s` · `$0` CPU |
| **4. 3DGS Optimization** | [`ArthurBrussee/brush`](https://github.com/ArthurBrussee/brush) `v0.3.0` (**Apache-2.0**) | Headless Vulkan/wgpu 3DGS training (`--sh-degree 0 --with-viewer false`) | `~43 s` (`fast-5k`, `28.32 dB` PSNR) · `~90 s` (`balanced-10k`, `28.49 dB` PSNR) |
| **5. Streaming Compaction** | `splat-stream-ingest.ts` (**MIT**) | Progressive-slab streaming `.ply` -> RUB `.spz` v3 (`13.73x` / `~14x` smaller), `captureEnvelope` + 10 cm `WalkGrid` | `< 0.5 s` · `2.87 MiB` `.spz` v3 |

Every baked room is automatically stamped with `license: "Apache-2.0"` and `commercialUseAllowed: true`, so `export player --commercial-only`, `export engine --commercial-only`, and `bundle export --commercial-only` pass cleanly with zero non-commercial blockers.

> **Important:** Always use `facebook/map-anything-apache` (Apache-2.0) — **never** the non-commercial `facebook/map-anything` (CC-BY-NC-4.0) checkpoint. `charter-worlds bake` hard-locks the model ID to `facebook/map-anything-apache` (`--apache`).

---

## Step 1: Verify Your Local Toolchain (`doctor --bake`)

Check that `python` (with `mapanything` + CUDA), `brush` (`brush_app`), and optional `ffmpeg` are discoverable on `PATH` (or via `CHARTER_BAKE_PYTHON`, `CHARTER_BAKE_BRUSH`, `CHARTER_BAKE_FFMPEG`):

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
charter-worlds bake ./clip.mp4 --room chapel-nave --data-dir ./my-world --preset fast-5k --dry-run --json
```

Run the full local pipeline on a folder of sharp frames (`.png` / `.jpg` / `.webp`) or a short video clip (`.mp4` / `.mov` / `.mkv` / `.webm`):

```bash
# Default fast preset (~50 s total on RTX 5090, 5,000 Brush SH0 steps)
charter-worlds bake ./chapel-frames/ --room chapel-nave --data-dir ./my-world

# Balanced preset (~90 s total on RTX 5090, 10,000 Brush SH0 steps)
charter-worlds bake ./clip.mp4 --room chapel-nave --project cloister-chapel-demo --data-dir ./my-world --preset balanced-10k
```

What `charter-worlds bake` executes automatically:

1. Validates the input path (rejects leading `-` flags, symlinks, and unsupported extensions) and extracts `32` frames via `ffmpeg` if given a video.
2. Runs `facebook/map-anything-apache` (`--apache`, `memory_efficient_inference=True`) in a sanitized child environment to generate COLMAP poses + sparse points.
3. Runs `inspectColmapDir()` automatically — if `OPPOSITE_VIEW_COLLAPSE` fires, `bake` stops cleanly with an actionable hint instead of producing a ghosted room (pass `--force-collapse` only if you intentionally want to override the gate).
4. Runs `brush` with `--sh-degree 0 --with-viewer false` and waits strictly for process `'close'` before ingesting the output `.ply`.
5. Streams the resulting `.ply` through `ingestSplatStream()` into canonical RUB `.spz` v3, attaches `captureEnvelope` and `Apache-2.0` provenance, extracts a fresh 10 cm `WalkGrid`, saves the room inside your project, and cleans up its temporary workspace in `finally`.

---

## Capture Trajectory Guidance: Arcs vs. Occluded Rings

Single-pass feedforward pose estimators like `MapAnything-Apache` rely on **visual overlap between frames**:

- **Best Results — Continuous Overlapping Parallax Arcs:** Walk smoothly along a `30°–180°` arc or forward corridor sweep while keeping shared architectural landmarks in view across adjacent frames (`24–32` sharp frames, minimal motion blur). This produces crisp depth parallax, passes `inspect colmap` cleanly (`front-hemisphere` `captureEnvelope`), and pairs seamlessly with Charter Worlds' oriented frustum-fan `WalkGrid` and Studio soft yaw cone lock.
- **Avoid — Occluded Symmetric 360° Rings Around Solid Center Obstacles:** Circling completely around an opaque wall, pillar, or back-to-back facade without continuous visual bridges causes opposite sides to lack shared correspondences. Feedforward estimators fold opposing views inward onto the same plane (collapse ratio `~0.23`), which `inspect colmap` catches as `OPPOSITE_VIEW_COLLAPSE`. If you need a full `360-room` interior, capture overlapping corner-to-corner transitions from inside the room so every frame shares landmarks with its neighbors.

---

## Why `--sh-degree 0` + `.spz` v3 Yields ~14× Compression

Standard 3DGS exporters default to Spherical Harmonics degree 3 (`f_rest_0` through `f_rest_44` — `45` extra `float32` coefficients per Gaussian = `180` extra bytes per splat, over `75%` of an uncompressed `.ply` file).

- Charter Worlds' WebGL2 renderer and multi-engine baker operate strictly at **SH0** (diffuse base color + exposure/tint grading + depth fog), so `f_rest_*` bands are never rendered in the Web Player or Studio.
- Training Brush directly with `--sh-degree 0` speeds up optimization, prevents high-frequency view-dependent floater noise, and avoids writing unused `f_rest_*` floats.
- Streaming ingestion (`src/server/splat-stream-ingest.ts`) also strips any residual `f_rest_*` properties on the fly (even from third-party SH3 `.ply` uploads up to `256 MiB`), applies canonical `RDF -> RUB` axis normalization (`C = diag(1, -1, -1)`), and encodes quantized Niantic `.spz` v3 — reducing a typical `~39.4 MiB` Brush `.ply` down to **`2.87 MiB` `.spz` v3 (`13.73×` / `~14×` compression)** ready for instant Web Player delivery and 1-click engine export.
