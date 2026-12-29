# Track B — `colab-runner` Open-Source World-Model Bake-Off Lane

Benchmarks two commercial-safe Apache-2.0 open-source candidates and one research-only model on Google Colab via `E:/AI/colab-runner`:

1. **`Zing-0.5`** (`seedleap/zing-0.5`, 5B, `832×480 @ 24 fps`, WASD/IJKL + live mid-rollout text steering)
2. **`ABot-World-0.5 Iris-5B`** (`acvlab/ABot-World-0-5-5B-Iris`, `1280×704 @ 17–21 fps`, `1.2 s` TTFF, image-anchored)
3. **`FlashWorld`** (`Apache-2.0 (code) / CC-BY-NC-SA-4.0 (weights - research ceiling only)`; single-image → `.spz` 3D Gaussian Splat baked in ~7 s → browser walks at 60–120 FPS at `$0/s`)

## Matrix & 5-Gate Rubric

- **36 cells:** `3 models × 3 rooms` (`chapel-nave`, `crypt-chamber`, `harbor-crossing` `market-square`) `× 4 stylized art presets` (`chiaroscuro-oil-impasto`, `tinted-ink-woodcut`, `storybook-gouache`, `weathered-fresco`) on one `385`-frame (`1+4N`, `16 s`) deterministic action script.
- Regenerate `eval-matrix.json` anytime from live Charter Worlds compilers:
  ```bash
  npx tsx bench/colab/export-matrix.ts
  ```

## `$0.00` Verification (Zero Colab Calls)

Run from WSL inside `E:\AI\charter-worlds\charter-worlds\bench\colab`:

```bash
# 1. Spec & contract validation (no Colab API calls)
PYTHONPATH=/mnt/e/AI/colab-runner python3 -m colab_runner launch --spec colab-window.toml --out-dir runs/dry --dry

# 2. Full local CPU rehearsal (executes setup + cpu_dry_run + output collection at $0.00)
PYTHONPATH=/mnt/e/AI/colab-runner python3 -m colab_runner launch --spec colab-window.toml --out-dir runs/local-cpu --local-cpu
```

## Paid Colab GPU Window (Requires Explicit Director Compute Grant)

Always check live WSL Colab queues (`ps -ef | grep -E 'colab|queue|launch_'`) before launching so active studies are never disrupted, and follow the 3-stop-reason contract (`Cap`, `Wall`, `Dead job`). Zero capacity probes.

```bash
# Window 1 on A100 40GB (~5.3 CU/hr, bounded to 8.0 CU / 60 min):
PYTHONPATH=/mnt/e/AI/colab-runner python3 -m colab_runner launch --spec colab-window.toml --out-dir runs/window1-a100 --cap 8.0 --max-rate 7.0
```
