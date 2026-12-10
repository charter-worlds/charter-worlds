// test/cli.test.ts
// Real-boundary subprocess verification of the compiled `dist/server/cli.js` binary.

import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';

const execFileAsync = promisify(execFile);
const CLI_PATH = resolve(process.cwd(), 'dist/server/cli.js');
const HAS_BUILT_CLI = existsSync(CLI_PATH);
const PKG_VERSION = (
  JSON.parse(readFileSync(resolve(process.cwd(), 'package.json'), 'utf8')) as { version: string }
).version;

interface ExecResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

async function runCli(args: readonly string[]): Promise<ExecResult> {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [CLI_PATH, ...args], {
      timeout: 10_000,
    });
    return { exitCode: 0, stdout, stderr };
  } catch (err) {
    const e = err as { code?: number; stdout?: string; stderr?: string };
    return {
      exitCode: typeof e.code === 'number' ? e.code : 2,
      stdout: e.stdout ?? '',
      stderr: e.stderr ?? '',
    };
  }
}

describe.skipIf(!HAS_BUILT_CLI)('Charter Worlds CLI Binary (real process boundary)', () => {
  it('prints --help and exits 0', async () => {
    const res = await runCli(['--help']);
    expect(res.exitCode).toBe(0);
    expect(res.stdout).toContain(`charter-worlds v${PKG_VERSION}`);
    expect(res.stdout).toContain('--allow-non-loopback');
    expect(res.stdout).toContain('--data-dir');
  });

  it('prints --version matching package version and exits 0', async () => {
    const res = await runCli(['--version']);
    expect(res.exitCode).toBe(0);
    expect(res.stdout.trim()).toBe(PKG_VERSION);
  });

  it('rejects unknown flags with structured INPUT_UNKNOWN_FLAG (exit 1, no stack trace)', async () => {
    const res = await runCli(['--definitely-not-a-flag']);
    expect(res.exitCode).toBe(1);
    expect(res.stderr).toContain('"code":"INPUT_UNKNOWN_FLAG"');
    expect(res.stderr).toContain('"hint":');
    expect(res.stderr).not.toContain('\n    at ');
  });

  it('refuses non-loopback host binding without --allow-non-loopback (exit 1)', async () => {
    const res = await runCli(['--host', '0.0.0.0']);
    expect(res.exitCode).toBe(1);
    expect(res.stderr).toContain('"code":"PERM_NON_LOOPBACK_HOST"');
    expect(res.stderr).toContain('--allow-non-loopback');
  });
});
