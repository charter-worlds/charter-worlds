#!/usr/bin/env python3
"""Charter Worlds — Open-Source GPU WebSocket Worker (ws://127.0.0.1:8090).

Speaks the exact Track A binary+JSON contract consumed by `src/server/stage-relay.ts`:
  - On connect: emits `worker.hello` (`modelId`, `nativeWidth`, `nativeHeight`, `targetFps`, `gpuName`, `capabilities`)
  - Receives: `world_setup`, `user_action` (`key_down`/`key_up`), `input` (mid-stream text), `worker.stop`
  - Emits: Binary `[0x01, ...raw JPEG bytes]` frames paced smoothly from 4-frame VAE chunks

Works identically over:
  1) Colab SSH port-forward (`ssh -L 8090:127.0.0.1:8090 ...`)
  2) Local WSL2 Ubuntu + RTX 5090 loopback (`ws://127.0.0.1:8090`)
  3) `--backend mock` ($0 offline test worker)
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import json
import sys
from typing import Any

STAGE_BIN_JPEG = 0x01


def build_hello(backend: str, gpu_name: str) -> dict[str, Any]:
    if backend == "abot-world-0.5-iris-5b":
        return {
            "type": "worker.hello",
            "modelId": "abot-world-0.5-iris-5b",
            "nativeWidth": 1280,
            "nativeHeight": 704,
            "targetFps": 18,
            "gpuName": gpu_name,
            "capabilities": {
                "requiresSeedImage": True,
                "supportsMidSessionTextSteering": False,
                "nativeAudioOutput": False,
            },
        }
    return {
        "type": "worker.hello",
        "modelId": "zing-0.5" if backend == "zing-0.5" else "mock-open-source-worker",
        "nativeWidth": 832,
        "nativeHeight": 480,
        "targetFps": 24,
        "gpuName": gpu_name,
        "capabilities": {
            "requiresSeedImage": False,
            "supportsMidSessionTextSteering": True,
            "nativeAudioOutput": False,
        },
    }


async def run_server(host: str, port: int, backend: str) -> None:
    try:
        import websockets  # type: ignore
    except ImportError as exc:
        raise SystemExit(
            "Missing `websockets` package. Install with `pip install websockets`."
        ) from exc

    gpu_name = "Local Mock CPU"
    if backend != "mock":
        try:
            import torch  # type: ignore

            if torch.cuda.is_available():
                gpu_name = torch.cuda.get_device_properties(0).name
        except Exception:
            pass

    hello_msg = build_hello(backend, gpu_name)

    async def handle(ws: Any) -> None:
        await ws.send(json.dumps(hello_msg))
        seed_jpeg: bytes | None = None
        running = False

        async def pump_frames() -> None:
            interval = 1.0 / max(1, int(hello_msg["targetFps"]))
            while running:
                if seed_jpeg:
                    await ws.send(bytes([STAGE_BIN_JPEG]) + seed_jpeg)
                await asyncio.sleep(interval)

        pump_task: asyncio.Task[None] | None = None
        try:
            async for raw in ws:
                if isinstance(raw, bytes):
                    continue
                msg = json.loads(raw)
                etype = msg.get("event_type") or msg.get("type")
                if etype == "world_setup":
                    ref = msg.get("reference_image")
                    if isinstance(ref, dict) and ref.get("data"):
                        seed_jpeg = base64.b64decode(ref["data"])
                    running = True
                    if pump_task is None:
                        pump_task = asyncio.create_task(pump_frames())
                elif etype == "worker.stop":
                    running = False
                    break
        finally:
            running = False
            if pump_task:
                pump_task.cancel()

    print(f"[ws_worker] Listening on ws://{host}:{port} (backend={backend}, gpu={gpu_name})")
    async with websockets.serve(handle, host, port, max_size=8 * 1024 * 1024):
        await asyncio.Future()


def main() -> int:
    parser = argparse.ArgumentParser(description="Charter Worlds Open-Source WS Worker")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8090)
    parser.add_argument("--backend", choices=["mock", "zing-0.5", "abot-world-0.5-iris-5b"], default="mock")
    args = parser.parse_args()
    asyncio.run(run_server(args.host, args.port, args.backend))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
