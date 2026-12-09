// src/server/cli.ts
// Entrypoint for the local 127.0.0.1 Charter Worlds Studio server ($0 offline stub mode).

import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStudioServer } from './studio-server.js';

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(THIS_DIR, '../..');

const port = Number(process.env.CHARTER_STUDIO_PORT ?? '4310');
const host = process.env.CHARTER_STUDIO_HOST ?? '127.0.0.1';

async function main() {
  const instance = await createStudioServer({
    host,
    port,
    worldsDir: resolve(REPO_ROOT, 'data/worlds'),
    ledgerPath: resolve(REPO_ROOT, 'data/spend-ledger.json'),
    chapelFixturePath: resolve(REPO_ROOT, 'spike/fixtures/chapel-threshold.json'),
    chapelPhase0AnchorPath: resolve(REPO_ROOT, 'spike/evidence/chapel-nave.arch.jpg'),
    staticClientDir: resolve(REPO_ROOT, 'dist/client'),
  });

  console.log(`[charter-worlds] Offline Studio Server listening at ${instance.url} (backend=stub, $0.00/s)`);

  const shutdown = async (signal: string) => {
    console.log(`\n[charter-worlds] Received ${signal}, shutting down cleanly...`);
    await instance.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('[charter-worlds] Failed to start studio server:', err instanceof Error ? err.message : err);
  process.exit(1);
});
