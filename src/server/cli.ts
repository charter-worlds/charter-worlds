// src/server/cli.ts
// Entrypoint for the local 127.0.0.1 Charter Worlds Studio server ($0 offline stub mode).

import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStudioServer } from './studio-server.js';

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(THIS_DIR, '../..');

function loadDotEnvIfPresent(): void {
  const envPath = resolve(REPO_ROOT, '.env');
  if (!existsSync(envPath)) return;
  for (const rawLine of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    const val = line.slice(eq + 1).trim();
    if (!(key in process.env) || process.env[key] === '') {
      process.env[key] = val;
    }
  }
}

loadDotEnvIfPresent();

const port = Number(process.env.CHARTER_STUDIO_PORT ?? '4310');
const host = process.env.CHARTER_STUDIO_HOST ?? '127.0.0.1';

async function main() {
  const instance = await createStudioServer({
    host,
    port,
    worldsDir: resolve(REPO_ROOT, 'data/worlds'),
    ledgerPath: resolve(REPO_ROOT, 'data/spend-ledger.json'),
    activeRescuePath: resolve(REPO_ROOT, 'data/active-genie4-session.json'),
    chapelFixturePath: resolve(REPO_ROOT, 'spike/fixtures/chapel-threshold.json'),
    chapelPhase0AnchorPath: resolve(REPO_ROOT, 'spike/evidence/chapel-nave.arch.jpg'),
    staticClientDir: resolve(REPO_ROOT, 'dist/client'),
  });

  console.log(
    `[charter-worlds] Studio Server listening at ${instance.url} (ws=${instance.url.replace('http', 'ws')}/api/stage · default=stub $0.00/s)`,
  );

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
