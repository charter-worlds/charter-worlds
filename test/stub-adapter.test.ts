// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
import { describe, expect, it } from 'vitest';
import { StubWorldModelAdapter } from '../src/adapters/stub-adapter.js';
import { encodeAnchorJpeg, generateSyntheticRoomImage } from '../src/server/anchor-codec.js';
import { ANCHOR_MAX_BYTES } from '../src/shared/schema.js';

describe('StubWorldModelAdapter ($0 offline adapter)', () => {
  it('runs a full session lifecycle with controls, impulse cooldown, valid <=46 KB capture, and zero leaks', async () => {
    const adapter = new StubWorldModelAdapter({ ttffMs: 5, impulseCooldownMs: 100 });
    expect(adapter.capabilities.estimatedCostPerSecUsd).toBe(0);

    const handle = await adapter.startSession({
      roomId: 'chapel-nave',
      compiledPrompt: 'First-person POV inside chapel nave. Audio: Footsteps on stone.',
    });
    expect(adapter.getActiveSessionCount()).toBe(1);

    await handle.sendControl('move_forward', 'down');
    await handle.sendControl('move_forward', 'up');

    const firstImpulse = await handle.steerWorld({ kind: 'environment', text: 'Candles flare' });
    const blockedImpulse = await handle.steerWorld({ kind: 'npc_speech', text: 'Halt!' });
    expect(firstImpulse.accepted).toBe(true);
    expect(blockedImpulse.accepted).toBe(false);
    expect(blockedImpulse.reason).toBe('cooldown_active');

    const captured = await handle.captureFrameJpeg(ANCHOR_MAX_BYTES);
    expect(captured.mimeType).toBe('image/jpeg');
    expect(captured.width).toBe(1280);
    expect(captured.height).toBe(720);
    expect(captured.byteLength).toBeLessThanOrEqual(ANCHOR_MAX_BYTES);

    // Leak check must throw while session is still open
    expect(() => adapter.assertNoLeakedSessions()).toThrow(/Leaked StubWorldModelAdapter/);

    const receipt = await handle.terminate('user_freeze');
    expect(receipt.estimatedCostUsd).toBe(0);
    expect(receipt.terminationReason).toBe('user_freeze');
    expect(() => adapter.assertNoLeakedSessions()).not.toThrow();
  });

  it('passes through seedImage on captureFrameJpeg and rejects post-termination operations', async () => {
    const stub = new StubWorldModelAdapter({ ttffMs: 0, impulseCooldownMs: 50 });
    const seedImg = (await encodeAnchorJpeg(await generateSyntheticRoomImage(2), ANCHOR_MAX_BYTES))
      .payload;
    const h = await stub.startSession({
      roomId: 'dock-square',
      compiledPrompt: 'First-person POV dock.',
      seedImage: seedImg,
    });
    expect((await h.captureFrameJpeg(ANCHOR_MAX_BYTES)).byteLength).toBe(seedImg.byteLength);
    await h.terminate('user_freeze');
    await expect(h.terminate('user_freeze')).rejects.toThrow(/more than once/);
    await expect(h.sendControl('move_forward', 'down')).rejects.toThrow(/already terminated/);
    expect((await h.steerWorld({ kind: 'environment', text: 'late' })).accepted).toBe(false);
    expect(stub.traces).toHaveLength(1);
  });
});
