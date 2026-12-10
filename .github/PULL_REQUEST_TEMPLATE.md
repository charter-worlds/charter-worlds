## Summary
<!-- Summarize what changed and why. -->

## Verification
- [ ] `npm audit --audit-level=high` (`0` high/critical vulnerabilities)
- [ ] `npm run typecheck` (`0` server and client TypeScript errors)
- [ ] `npm test` (all Vitest suites passing, including new regression tests)
- [ ] `npm run build` (clean `dist/client` production bundle with zero server imports/secrets)

## Security & Licensing Checklist
- [ ] No API keys, tokens, `.env` files, or local machine paths included
- [ ] Client/server boundary (`tsconfig.client.json`) preserved
- [ ] `127.0.0.1`, `X-Charter-Token`, and `SpendGuard` controls preserved
