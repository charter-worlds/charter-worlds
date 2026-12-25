// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/cli.test.ts
// Real-boundary subprocess verification of the compiled `dist/server/cli.js` binary.

import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CliExitError,
  formatStructuredError,
  isLoopbackHost,
  loadDotEnvIfPresent,
  parseCliArgs,
  printHelp,
  readPackageVersion,
  redactSecrets,
  runCli as runCliInProcess,
} from '../src/server/cli.js';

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

  it('runs real-process audit --json on an initialized demo workspace and forwards --help for audit and bake-voices', () => {
    const demoDir = mkdtempSync(join(tmpdir(), 'charter-cli-audit-'));
    try {
      execFileSync(process.execPath, [CLI_PATH, 'init', demoDir, '--demo', '--json'], {
        encoding: 'utf8',
        timeout: 15_000,
      });

      const auditStdout = execFileSync(
        process.execPath,
        [CLI_PATH, 'audit', demoDir, '--json'],
        { encoding: 'utf8', timeout: 10_000 },
      );
      const auditJson = JSON.parse(auditStdout.trim()) as {
        action: string;
        ok: boolean;
        solvable: boolean;
        errorCount: number;
      };
      expect(auditJson.action).toBe('audit');
      expect(auditJson.ok).toBe(true);
      expect(auditJson.solvable).toBe(true);
      expect(auditJson.errorCount).toBe(0);

      const auditHelp = execFileSync(process.execPath, [CLI_PATH, 'audit', '--help'], {
        encoding: 'utf8',
        timeout: 10_000,
      });
      expect(auditHelp.length).toBeGreaterThan(0);

      const bakeVoicesHelp = execFileSync(
        process.execPath,
        [CLI_PATH, 'bake-voices', '--help'],
        { encoding: 'utf8', timeout: 10_000 },
      );
      expect(bakeVoicesHelp.length).toBeGreaterThan(0);
    } finally {
      rmSync(demoDir, { recursive: true, force: true });
    }
  });
});

describe('CLI argument parser, .env loader, and structured error redaction', () => {
  const tempDirs: string[] = [];
  afterEach(() => {
    while (tempDirs.length > 0) {
      rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it('parses all valid CLI flags (= and space forms) and enforces validation boundaries', () => {
    expect(readPackageVersion()).toBe(PKG_VERSION);
    expect(isLoopbackHost('127.0.0.1')).toBe(true);
    expect(isLoopbackHost('LOCALHOST')).toBe(true);
    expect(isLoopbackHost('::1')).toBe(true);
    expect(isLoopbackHost('0.0.0.0')).toBe(false);

    const parsed1 = parseCliArgs([
      '--port',
      '4500',
      '--host',
      'localhost',
      '--data-dir',
      './custom-data',
      '--log-level',
      'verbose',
    ]);
    expect(parsed1.port).toBe(4500);
    expect(parsed1.host).toBe('localhost');
    expect(parsed1.logLevel).toBe('verbose');
    expect(parsed1.debug).toBe(false);

    const parsed2 = parseCliArgs([
      '--port=4501',
      '--host=0.0.0.0',
      '--allow-non-loopback',
      '--data-dir=./data-2',
      '--debug',
    ]);
    expect(parsed2.port).toBe(4501);
    expect(parsed2.host).toBe('0.0.0.0');
    expect(parsed2.allowNonLoopback).toBe(true);
    expect(parsed2.debug).toBe(true);
    expect(parsed2.logLevel).toBe('debug');

    const parsed3 = parseCliArgs(['-h', '-V', '--log-level', 'debug']);
    expect(parsed3.help).toBe(true);
    expect(parsed3.version).toBe(true);
    expect(parsed3.debug).toBe(true);

    // Validation errors
    expect(() => parseCliArgs(['--port'])).toThrow(CliExitError);
    expect(() => parseCliArgs(['--port', '70000'])).toThrow(/Invalid port/);
    expect(() => parseCliArgs(['--log-level', 'loud'])).toThrow(/Invalid log level/);
    expect(() => parseCliArgs(['--host', '0.0.0.0'])).toThrow(/Refusing to bind non-loopback/);
    expect(() => parseCliArgs(['--nope'])).toThrow(/Unknown CLI argument/);
  });

  it('loads .env keys without overwriting existing env, redacts secrets, and formats structured errors', () => {
    const dir = mkdtempSync(join(tmpdir(), 'charter-cli-env-'));
    tempDirs.push(dir);
    writeFileSync(
      join(dir, '.env'),
      '# comment\nINVALID_LINE\nCHARTER_TEST_DOTENV_KEY=loaded_value\nCHARTER_TEST_KEEP=should_not_override\n',
      'utf8',
    );
    const prevKeep = process.env.CHARTER_TEST_KEEP;
    const prevKey = process.env.CHARTER_TEST_DOTENV_KEY;
    const prevGemini = process.env.GEMINI_API_KEY;
    process.env.CHARTER_TEST_KEEP = 'existing_value';
    delete process.env.CHARTER_TEST_DOTENV_KEY;
    process.env.GEMINI_API_KEY = 'sentinel_secret_value_12345';

    try {
      loadDotEnvIfPresent(dir);
      expect(process.env.CHARTER_TEST_DOTENV_KEY).toBe('loaded_value');
      expect(process.env.CHARTER_TEST_KEEP).toBe('existing_value');

      const fakeKeyPattern = `AIza${'A'.repeat(30)}`;
      const redacted = redactSecrets(`key=${fakeKeyPattern} env=sentinel_secret_value_12345`);
      expect(redacted).not.toContain(fakeKeyPattern);
      expect(redacted).not.toContain('sentinel_secret_value_12345');
      expect(redacted).toContain('[REDACTED]');

      const cliErr = new CliExitError({
        code: 'TEST_CODE',
        message: 'Failed with sentinel_secret_value_12345',
        hint: 'Try again',
        retryable: false,
        exitCode: 1,
      });
      const f1 = formatStructuredError(cliErr, false);
      expect(f1.exitCode).toBe(1);
      expect(f1.payload).toContain('[REDACTED]');
      expect(f1.payload).not.toContain('"stack"');

      const f2 = formatStructuredError(new Error('Boom sentinel_secret_value_12345'), true);
      expect(f2.exitCode).toBe(2);
      expect(f2.payload).toContain('"code":"RUNTIME_START_FAILED"');
      expect(f2.payload).toContain('"stack"');
      expect(f2.payload).not.toContain('sentinel_secret_value_12345');

      const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
      printHelp(PKG_VERSION);
      expect(spy).toHaveBeenCalledWith(expect.stringContaining(`charter-worlds v${PKG_VERSION}`));
      spy.mockRestore();
    } finally {
      if (prevKeep === undefined) delete process.env.CHARTER_TEST_KEEP;
      else process.env.CHARTER_TEST_KEEP = prevKeep;
      if (prevKey === undefined) delete process.env.CHARTER_TEST_DOTENV_KEY;
      else process.env.CHARTER_TEST_DOTENV_KEY = prevKey;
      if (prevGemini === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevGemini;
    }
  });

  it('executes in-process runCli(["--version"]) and runCli(["--help"]) cleanly', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await runCliInProcess(['--version']);
      await runCliInProcess(['--help']);
      expect(logSpy).toHaveBeenCalledTimes(2);
    } finally {
      logSpy.mockRestore();
    }
  });
});
