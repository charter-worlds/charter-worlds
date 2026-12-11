// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// test/genie-sdk-types.test.ts
// Dev-only structural type & runtime contract verification between the optional `@google/genai`
// peer dependency and Charter Worlds' zero-leak local `GenieSdkLike` interface.

import { describe, expect, it } from 'vitest';
import type * as GoogleGenAiModule from '@google/genai';
import {
  GENIE_SDK_INSTALL_MESSAGE,
  Genie4SdkNotInstalledError,
  isGenie4SdkInstalled,
  loadGenie4Sdk,
  type GenieSdkLike,
} from '../src/server/stage-relay.js';

// Compile-time contract assertion: if `@google/genai` breaks the `GoogleGenAI` + `interactions.create`/`connect`
// shape we rely on, `npm run typecheck` fails immediately in dev without leaking `@google/genai` into `dist/*.d.ts`.
type AssertGenieSdkCompatible<T extends GenieSdkLike> = T;
type _VerifiedGenieSdkModule = AssertGenieSdkCompatible<typeof GoogleGenAiModule>;

describe('PR 9A Optional @google/genai Peer Contract', () => {
  it('loads installed dev peer dynamically and satisfies GenieSdkLike structurally', async () => {
    expect(isGenie4SdkInstalled()).toBe(true);
    const sdk = await loadGenie4Sdk();
    const typedCheck: _VerifiedGenieSdkModule | GenieSdkLike = sdk;
    expect(typeof typedCheck.GoogleGenAI).toBe('function');

    const err = new Genie4SdkNotInstalledError();
    expect(err.code).toBe('GENIE_SDK_NOT_INSTALLED');
    expect(err.message).toBe(GENIE_SDK_INSTALL_MESSAGE);
  });
});
