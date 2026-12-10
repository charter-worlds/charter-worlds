# Contributing to Charter Worlds

Thank you for helping improve **Charter Worlds**!

## Prerequisites

- **Node.js:** `>= 22.0.0`
- **Python (optional):** `>= 3.11` for offline `bench/colab` CPU dry-runs (`run_eval.py --mode local-cpu`)

## Local Setup & Verification

```bash
npm ci
npm audit --audit-level=high
npm run typecheck
npm test
npm run build
```

To verify Python evaluation and worker scripts syntax and offline CPU dry-run:

```bash
python3 -m py_compile bench/colab/*.py
python3 bench/colab/run_eval.py --mode local-cpu --max-cells 4 --work-root /tmp/cw-eval
```

## Development Boundaries

1. **Maintain the client/server isolation:** Do not import `src/server/**`, Node built-ins, or API environment variables into `src/client/**` or `src/shared/**`. Verify with `npm run typecheck` and `npm run build`.
2. **Preserve spend & CSRF guards:** Keep all HTTP server bindings on `127.0.0.1`, retain `X-Charter-Token` and loopback `Origin` checks on mutations and WebSocket upgrades, and never bypass `SpendGuard` limits.
3. **Regression tests required:** Every bug fix or new feature must include automated `vitest` regression coverage in `test/` before merging.
4. **No secrets or personal paths:** Never commit `.env` files, API keys, tokens, or local machine paths into source, fixtures, or receipts.

## Licensing

Charter Worlds is licensed under the [MIT License](LICENSE). By contributing, you agree that your contributions are licensed under the same MIT License (inbound = outbound).
