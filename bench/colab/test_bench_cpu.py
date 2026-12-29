# SPDX-License-Identifier: MIT
"""Fast CPU-only unit tests for Charter Worlds Track B bench/colab modules.

Runs with Python stdlib `unittest` even when heavy GPU/CV deps (`torch`, `cv2`,
`numpy`, `PIL`) are not installed.
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import http
import importlib
import importlib.util
import json
import subprocess
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest import mock

BENCH_DIR = Path(__file__).resolve().parent
if str(BENCH_DIR) not in sys.path:
    sys.path.insert(0, str(BENCH_DIR))

import gpu_flashworld
import run_eval
import vitals_monitor
import ws_worker

_HAS_NUMPY = importlib.util.find_spec("numpy") is not None
_HAS_CV2 = importlib.util.find_spec("cv2") is not None
_HAS_TORCH = importlib.util.find_spec("torch") is not None
_HAS_PIL = importlib.util.find_spec("PIL") is not None


def _parse_jpeg_markers(data: bytes) -> dict[str, object]:
    """Minimal ISO/IEC 10918-1 marker walker verifying JPEG structure without external deps."""
    if not data.startswith(b"\xff\xd8"):
        raise AssertionError("Missing JPEG SOI (0xFF 0xD8)")
    if not data.endswith(b"\xff\xd9"):
        raise AssertionError("Missing JPEG EOI (0xFF 0xD9)")
    pos = 2
    markers: list[int] = []
    comments: list[str] = []
    dimensions: tuple[int, int] | None = None
    while pos < len(data) - 2:
        if data[pos] != 0xFF:
            raise AssertionError(f"Expected marker prefix 0xFF at offset {pos}, got 0x{data[pos]:02X}")
        while pos < len(data) and data[pos] == 0xFF:
            pos += 1
        marker = data[pos]
        pos += 1
        markers.append(marker)
        if marker == 0xDA:  # SOS: start of entropy-coded scan until EOI
            break
        if marker == 0xD9:
            break
        seg_len = int.from_bytes(data[pos : pos + 2], "big")
        seg_payload = data[pos + 2 : pos + seg_len]
        if marker == 0xC0:  # SOF0
            h = int.from_bytes(seg_payload[1:3], "big")
            w = int.from_bytes(seg_payload[3:5], "big")
            dimensions = (w, h)
        elif marker == 0xFE:  # COM
            comments.append(seg_payload.decode("utf-8", errors="replace"))
        pos += seg_len
    return {"markers": markers, "comments": comments, "dimensions": dimensions}


class _FakeTensor:
    """Minimal tensor stub for CPU unit testing attention dispatch guards."""

    def __init__(
        self,
        shape: tuple[int, ...],
        *,
        dtype: str = "bfloat16",
        is_cuda: bool = True,
        values: list[object] | None = None,
    ) -> None:
        self.shape = shape
        self.dtype = dtype
        self.is_cuda = is_cuda
        self.device = "cuda:0" if is_cuda else "cpu"
        self._values = list(values) if values is not None else [float(i) for i in range(shape[0] if shape else 0)]

    def numel(self) -> int:
        n = 1
        for d in self.shape:
            n *= d
        return n

    def item(self) -> object:
        return self._values[0]

    def transpose(self, dim0: int, dim1: int) -> _FakeTensor:
        dims = list(self.shape)
        dims[dim0], dims[dim1] = dims[dim1], dims[dim0]
        return _FakeTensor(tuple(dims), dtype=self.dtype, is_cuda=self.is_cuda, values=self._values)

    def unsqueeze(self, dim: int) -> _FakeTensor:
        dims = list(self.shape)
        dims.insert(dim, 1)
        return _FakeTensor(tuple(dims), dtype=self.dtype, is_cuda=self.is_cuda, values=self._values)

    def squeeze(self, dim: int) -> _FakeTensor:
        dims = list(self.shape)
        if dims[dim] == 1:
            dims.pop(dim)
        return _FakeTensor(tuple(dims), dtype=self.dtype, is_cuda=self.is_cuda, values=self._values)

    def __getitem__(self, idx: object) -> _FakeTensor:
        if isinstance(idx, int):
            return _FakeTensor((), dtype=self.dtype, is_cuda=self.is_cuda, values=[self._values[idx]])
        if isinstance(idx, slice):
            sliced = self._values[idx]
            dims = (len(sliced),) + self.shape[1:]
            return _FakeTensor(dims, dtype=self.dtype, is_cuda=self.is_cuda, values=sliced)
        raise TypeError(f"Unsupported index: {idx!r}")

    def __setitem__(self, idx: object, val: object) -> None:
        if isinstance(idx, slice) and isinstance(val, _FakeTensor):
            self._values[idx] = val._values
            return
        raise TypeError(f"Unsupported setitem: {idx!r}")


def _build_fake_torch_module() -> tuple[types.ModuleType, types.ModuleType]:
    fake_torch = types.ModuleType("torch")
    fake_torch.float16 = "float16"
    fake_torch.bfloat16 = "bfloat16"
    fake_torch.float32 = "float32"
    fake_torch.int32 = "int32"
    fake_torch.bool = "bool"
    fake_torch.Tensor = _FakeTensor
    fake_torch.no_grad = lambda: (lambda fn: fn)
    fake_torch.zeros_like = lambda t: _FakeTensor(
        t.shape, dtype=t.dtype, is_cuda=t.is_cuda, values=[0.0] * (t.shape[0] if t.shape else 0)
    )
    fake_torch.cuda = types.SimpleNamespace(is_available=lambda: False, empty_cache=lambda: None)

    fake_nn = types.ModuleType("torch.nn")
    fake_nn.Module = type("Module", (), {})
    fake_nn.Linear = type("Linear", (), {})

    fake_f = types.ModuleType("torch.nn.functional")
    fake_f.scaled_dot_product_attention = lambda q, k, v, **_kw: q
    fake_f.pad = lambda t, _pad: t

    fake_nn.functional = fake_f
    fake_torch.nn = fake_nn
    return fake_torch, fake_f


def _load_fresh_module(module_name: str, path: Path) -> types.ModuleType:
    spec = importlib.util.spec_from_file_location(module_name, str(path))
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class TestWsWorkerProtocol(unittest.TestCase):
    def test_build_hello_supported_and_unsupported(self) -> None:
        zing = ws_worker.build_hello("zing-0.5", "RTX 5090", target_fps=12)
        self.assertEqual(zing["type"], "worker.hello")
        self.assertEqual(zing["modelId"], "zing-0.5")
        self.assertEqual(zing["executionMode"], "generative")
        self.assertEqual(zing["targetFps"], 12)
        self.assertTrue(zing["capabilities"]["supportsMidSessionTextSteering"])

        mock_hello = ws_worker.build_hello("mock", "Local Mock CPU")
        self.assertEqual(mock_hello["modelId"], "mock-open-source-worker")
        self.assertEqual(mock_hello["executionMode"], "mock")

        # Truthful fail-closed identity: Iris-5B must not be misrepresented as live
        with self.assertRaises(NotImplementedError):
            ws_worker.build_hello("abot-world-0.5-iris-5b", "RTX 5090")

    def test_parse_json_object(self) -> None:
        self.assertEqual(ws_worker._parse_json_object('{"type": "worker.stop"}'), {"type": "worker.stop"})
        with self.assertRaises(ValueError):
            ws_worker._parse_json_object("[1, 2, 3]")
        with self.assertRaises(ValueError):
            ws_worker._parse_json_object("{not json")

    def test_decode_reference_image_bytes(self) -> None:
        payload = b"\x89PNG\r\n\x1a\nfake"
        b64 = base64.b64encode(payload).decode("ascii")
        self.assertEqual(ws_worker._decode_reference_image_bytes(b64), payload)
        self.assertEqual(ws_worker._decode_reference_image_bytes(f"data:image/png;base64,{b64}"), payload)

        with self.assertRaises(ValueError):
            ws_worker._decode_reference_image_bytes(123)
        with self.assertRaises(ValueError):
            ws_worker._decode_reference_image_bytes("")
        with self.assertRaises(ValueError):
            ws_worker._decode_reference_image_bytes("data:text/plain;base64,AAAA")
        with self.assertRaises(ValueError):
            ws_worker._decode_reference_image_bytes("!!!bad-b64!!!")
        with self.assertRaises(ValueError):
            ws_worker._decode_reference_image_bytes(b64, max_bytes=4)

    def test_extractors_and_key_map(self) -> None:
        self.assertEqual(ws_worker._extract_prompt({"world_prompt": {"text": "  chapel  "}}), "chapel")
        self.assertEqual(ws_worker._extract_prompt({"prompt": "vault"}), "vault")
        self.assertEqual(ws_worker._extract_prompt({"text": "courtyard"}), "courtyard")
        self.assertTrue(len(ws_worker._extract_prompt({})) > 0)

        self.assertEqual(
            ws_worker._extract_impulse_text({"content": [{"text": "candles"}, {"text": "flare"}]}),
            "candles flare",
        )
        self.assertEqual(ws_worker._extract_impulse_text({"text": "fog rolls in"}), "fog rolls in")
        self.assertEqual(ws_worker._extract_impulse_text({}), "")
        self.assertEqual(ws_worker.KEY_TO_ZING_INDEX["key_w"], 0)
        self.assertEqual(ws_worker.KEY_TO_ZING_INDEX["arrow_right"], 7)

    def test_mock_hud_no_seed_emits_valid_jpeg(self) -> None:
        self.assertEqual(ws_worker.SUPPORTED_BACKENDS, ("mock", "zing-0.5"))
        state = ws_worker.MockSessionState(target_fps=24)
        self.assertIsNone(state.apply_event({"event_type": "world_setup", "world_prompt": {"text": "Moonlit chapel"}}))
        frame1 = state.next_frame_jpeg()
        frame2 = state.next_frame_jpeg()

        info1 = _parse_jpeg_markers(frame1)
        info2 = _parse_jpeg_markers(frame2)
        self.assertEqual(info1["dimensions"], (832, 480))
        self.assertIn(0xC0, info1["markers"])
        self.assertIn(0xC4, info1["markers"])
        self.assertIn(0xDB, info1["markers"])
        self.assertIn(0xDA, info1["markers"])
        self.assertNotEqual(frame1, frame2)
        if not _HAS_PIL:
            self.assertTrue(any("MOCK frame=1" in c and "Moonlit chapel" in c for c in info1["comments"]))
            self.assertTrue(any("MOCK frame=2" in c for c in info2["comments"]))

    def test_mock_hud_non_jpeg_seed_reencoded_as_jpeg(self) -> None:
        fake_png = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDRfake-png-bytes"
        b64 = base64.b64encode(fake_png).decode("ascii")
        state = ws_worker.MockSessionState(target_fps=24)
        # In pure-Python fallback mode _validate_image_bytes returns early; re-encoding must still produce valid JPEG.
        with mock.patch.object(ws_worker, "_validate_image_bytes", return_value=None):
            err = state.apply_event(
                {
                    "event_type": "world_setup",
                    "prompt": "Lantern courtyard",
                    "reference_image": {"data": f"data:image/png;base64,{b64}"},
                }
            )
        self.assertIsNone(err)
        if not _HAS_PIL:
            frame = state.next_frame_jpeg()
            self.assertFalse(frame.startswith(b"\x89PNG"))
            info = _parse_jpeg_markers(frame)
            self.assertEqual(info["dimensions"], (832, 480))
            self.assertTrue(any("seed=yes" in c for c in info["comments"]))
        else:
            with self.assertRaises(ValueError):
                state.next_frame_jpeg()

    def test_mock_hud_tracks_keys_prompt_and_impulse(self) -> None:
        state = ws_worker.MockSessionState(target_fps=24)
        state.apply_event({"event_type": "world_setup", "prompt": "Stone nave"})
        state.apply_event({"event_type": "user_action", "action": "key_down", "input": "key_w"})
        state.apply_event({"event_type": "user_action", "action": "key_down", "input": "arrow_left"})
        f_keys = state.next_frame_jpeg()
        self.assertEqual(state.held_keys, {"key_w", "arrow_left"})

        state.apply_event({"event_type": "input", "content": [{"text": "candles flare"}]})
        f_imp = state.next_frame_jpeg()
        self.assertEqual(state.latest_impulse, "candles flare")
        self.assertNotEqual(f_keys, f_imp)

        state.apply_event({"event_type": "user_action", "action": "key_up", "input": "key_w"})
        f_up = state.next_frame_jpeg()
        self.assertEqual(state.held_keys, {"arrow_left"})

        # Compare identical frame_index with different key/impulse state to prove visual pixels vary
        base_f = ws_worker.render_mock_hud_jpeg(frame_index=5, held_keys=frozenset(), prompt="Stone nave")
        move_f = ws_worker.render_mock_hud_jpeg(frame_index=5, held_keys={"key_w", "key_d"}, prompt="Stone nave")
        imp_f = ws_worker.render_mock_hud_jpeg(
            frame_index=5,
            held_keys={"key_w", "key_d"},
            prompt="Stone nave",
            latest_impulse="altar ignites",
        )
        self.assertNotEqual(base_f, move_f)
        self.assertNotEqual(move_f, imp_f)
        if not _HAS_PIL:
            self.assertTrue(any("keys=W,J" in c for c in _parse_jpeg_markers(f_keys)["comments"]))
            self.assertTrue(any("impulse=candles flare" in c for c in _parse_jpeg_markers(f_imp)["comments"]))
            self.assertTrue(any("keys=J" in c for c in _parse_jpeg_markers(f_up)["comments"]))

    def test_mock_hud_jpeg_is_deterministic_same_inputs(self) -> None:
        a = ws_worker.render_mock_hud_jpeg(frame_index=3, fps=24.0, held_keys={"w"}, prompt="Vault", latest_impulse="fog")
        b = ws_worker.render_mock_hud_jpeg(frame_index=3, fps=24.0, held_keys={"w"}, prompt="Vault", latest_impulse="fog")
        self.assertEqual(a, b)


class _FakeV14Headers:
    """Minimal case-insensitive multi-value header stub mimicking websockets v13/v14 Headers."""

    def __init__(self, pairs: list[tuple[str, str]]) -> None:
        self._pairs = list(pairs)

    def get_all(self, name: str) -> list[str]:
        target = name.lower()
        return [v for k, v in self._pairs if k.lower() == target]


class _FakeV14Response:
    def __init__(self, status: http.HTTPStatus, body: str) -> None:
        self.status_code = int(status)
        self.status = status
        self.body = body
        self.headers: dict[str, str] = {}


class _FakeV14Connection:
    def respond(self, status: http.HTTPStatus, body: str) -> _FakeV14Response:
        return _FakeV14Response(status, body)


class _FakeWebSocket:
    """Async WebSocket connection stub for testing ws_worker.run_server handle() without websockets installed."""

    def __init__(self) -> None:
        self.sent: list[bytes | str] = []
        self.closed_code: int | None = None
        self.closed_reason: str | None = None
        self._incoming: asyncio.Queue[bytes | str | None] = asyncio.Queue()
        self.hello_received = asyncio.Event()

    async def send(self, payload: bytes | str) -> None:
        self.sent.append(payload)
        if isinstance(payload, str):
            try:
                if json.loads(payload).get("type") == "worker.hello":
                    self.hello_received.set()
            except Exception:
                pass

    async def close(self, code: int = 1000, reason: str = "") -> None:
        self.closed_code = code
        self.closed_reason = reason
        await self._incoming.put(None)

    def finish_client(self) -> None:
        self._incoming.put_nowait(None)

    def __aiter__(self) -> _FakeWebSocket:
        return self

    async def __anext__(self) -> bytes | str:
        item = await self._incoming.get()
        if item is None:
            raise StopAsyncIteration
        return item


class TestWsWorkerSecurityAndConcurrency(unittest.TestCase):
    def test_process_request_origin_validation_legacy_and_v14(self) -> None:
        hook = ws_worker._build_process_request(frozenset(), "")
        conn = _FakeV14Connection()

        async def _run() -> None:
            # Untrusted Origin rejected with HTTP 403 on legacy (path, headers) API
            legacy_res = await hook("/", {"Origin": "https://untrusted-origin.invalid"})
            self.assertIsNotNone(legacy_res)
            self.assertEqual(int(legacy_res[0]), 403)

            # Untrusted Origin rejected with HTTP 403 on v13/v14 (connection, request) API
            v14_req = types.SimpleNamespace(headers=_FakeV14Headers([("Origin", "https://untrusted-origin.invalid")]))
            v14_res = await hook(conn, v14_req)
            self.assertIsNotNone(v14_res)
            self.assertEqual(v14_res.status_code, 403)

            # Duplicate Origin headers rejected with HTTP 403
            dup_req = types.SimpleNamespace(
                headers=_FakeV14Headers([("Origin", "http://127.0.0.1:5173"), ("Origin", "https://evil.invalid")])
            )
            dup_res = await hook(conn, dup_req)
            self.assertIsNotNone(dup_res)
            self.assertEqual(dup_res.status_code, 403)

            # Non-browser loopback client omitting Origin succeeds on both APIs
            self.assertIsNone(await hook("/", {}))
            self.assertIsNone(await hook(conn, types.SimpleNamespace(headers=_FakeV14Headers([]))))

            # Explicit --allow-origin opt-in accepts listed origin and rejects others
            allow_hook = ws_worker._build_process_request(frozenset({"http://127.0.0.1:5173"}), "")
            self.assertIsNone(
                await allow_hook(conn, types.SimpleNamespace(headers=_FakeV14Headers([("Origin", "http://127.0.0.1:5173")])))
            )
            denied = await allow_hook(
                conn, types.SimpleNamespace(headers=_FakeV14Headers([("Origin", "https://untrusted-origin.invalid")]))
            )
            self.assertIsNotNone(denied)
            self.assertEqual(denied.status_code, 403)
            self.assertIsNone(await allow_hook("/", {}))

        asyncio.run(_run())

    def test_process_request_bearer_token_auth(self) -> None:
        hook = ws_worker._build_process_request(frozenset(), "secret-worker-token-42")
        conn = _FakeV14Connection()

        async def _run() -> None:
            # Missing Authorization header -> 401
            missing = await hook(conn, types.SimpleNamespace(headers=_FakeV14Headers([])))
            self.assertIsNotNone(missing)
            self.assertEqual(missing.status_code, 401)
            self.assertEqual(missing.headers.get("WWW-Authenticate"), "Bearer")

            # Invalid token -> 401 (legacy API)
            wrong = await hook("/", {"Authorization": "Bearer wrong-token"})
            self.assertIsNotNone(wrong)
            self.assertEqual(int(wrong[0]), 401)

            # Wrong scheme -> 401
            basic = await hook("/", {"Authorization": "Basic dXNlcjpwYXNz"})
            self.assertIsNotNone(basic)
            self.assertEqual(int(basic[0]), 401)

            # Valid token without Origin -> allowed
            self.assertIsNone(
                await hook(conn, types.SimpleNamespace(headers=_FakeV14Headers([("Authorization", "Bearer secret-worker-token-42")])))
            )
            self.assertIsNone(await hook("/", {"authorization": "Bearer secret-worker-token-42"}))

            # Untrusted Origin with valid token -> still rejected with 403
            bad_origin = await hook(
                conn,
                types.SimpleNamespace(
                    headers=_FakeV14Headers(
                        [
                            ("Origin", "https://untrusted-origin.invalid"),
                            ("Authorization", "Bearer secret-worker-token-42"),
                        ]
                    )
                ),
            )
            self.assertIsNotNone(bad_origin)
            self.assertEqual(bad_origin.status_code, 403)

        asyncio.run(_run())

    def test_run_server_enforces_origins_auth_and_session_cap(self) -> None:
        captured: dict[str, object] = {}
        server_ready = asyncio.Event()

        class _FakeServeCtx:
            def __init__(self, handler: object, host: str, port: int, **kwargs: object) -> None:
                captured["handler"] = handler
                captured["host"] = host
                captured["port"] = port
                captured["kwargs"] = kwargs

            async def __aenter__(self) -> _FakeServeCtx:
                server_ready.set()
                return self

            async def __aexit__(self, *_exc: object) -> None:
                return None

        fake_ws_mod = types.ModuleType("websockets")
        fake_ws_mod.serve = lambda handler, host, port, **kwargs: _FakeServeCtx(handler, host, port, **kwargs)

        async def _run() -> None:
            args = argparse.Namespace(
                host="127.0.0.1",
                port=8090,
                backend="mock",
                zing_repo="",
                model_dir="",
                precision="auto",
                local_attn_size=33,
                sink_size=5,
                memory_fraction=0.86,
                frames_per_block=1,
                allow_origin=[],
                auth_token="",
                max_sessions=1,
            )
            with mock.patch.dict(sys.modules, {"websockets": fake_ws_mod}), mock.patch.dict(
                ws_worker.os.environ, {"CHARTER_OS_WORKER_TOKEN": "env-shared-secret"}, clear=False
            ):
                server_task = asyncio.create_task(ws_worker.run_server(args))
                try:
                    await asyncio.wait_for(server_ready.wait(), timeout=2.0)
                    kwargs = captured["kwargs"]
                    assert isinstance(kwargs, dict)
                    self.assertEqual(kwargs["origins"], [None])
                    proc = kwargs["process_request"]
                    self.assertTrue(callable(proc))

                    # Verify env token + Origin enforcement through run_server's wired process_request
                    bad_origin = await proc("/", {"Origin": "https://untrusted-origin.invalid"})
                    self.assertEqual(int(bad_origin[0]), 403)
                    bad_auth = await proc("/", {"Authorization": "Bearer wrong"})
                    self.assertEqual(int(bad_auth[0]), 401)
                    self.assertIsNone(await proc("/", {"Authorization": "Bearer env-shared-secret"}))

                    handler = captured["handler"]
                    assert callable(handler)

                    # 1st active session acquires the single slot and receives worker.hello
                    ws1 = _FakeWebSocket()
                    t1 = asyncio.create_task(handler(ws1))
                    await asyncio.wait_for(ws1.hello_received.wait(), timeout=2.0)

                    # 2nd concurrent session is immediately rejected with 1013 and no worker.hello
                    ws2 = _FakeWebSocket()
                    await handler(ws2)
                    self.assertEqual(ws2.closed_code, 1013)
                    self.assertEqual(ws2.sent, [])

                    # Close 1st session -> releases slot
                    ws1.finish_client()
                    await asyncio.wait_for(t1, timeout=2.0)

                    # Probe connection closes immediately after worker.hello -> must not leak slot
                    ws_probe = _FakeWebSocket()
                    t_probe = asyncio.create_task(handler(ws_probe))
                    await asyncio.wait_for(ws_probe.hello_received.wait(), timeout=2.0)
                    ws_probe.finish_client()
                    await asyncio.wait_for(t_probe, timeout=2.0)

                    # Subsequent session succeeds after probe disconnects
                    ws3 = _FakeWebSocket()
                    t3 = asyncio.create_task(handler(ws3))
                    await asyncio.wait_for(ws3.hello_received.wait(), timeout=2.0)
                    self.assertIsNone(ws3.closed_code)
                    ws3.finish_client()
                    await asyncio.wait_for(t3, timeout=2.0)
                finally:
                    server_task.cancel()
                    try:
                        await server_task
                    except asyncio.CancelledError:
                        pass

        asyncio.run(_run())

    def test_cli_rejects_invalid_max_sessions(self) -> None:
        script = BENCH_DIR / "ws_worker.py"
        proc = subprocess.run(
            [sys.executable, str(script), "--max-sessions", "0"],
            capture_output=True,
            text=True,
            timeout=15,
        )
        self.assertEqual(proc.returncode, 2)
        self.assertIn("--max-sessions", proc.stderr)


class TestVitalsMonitor(unittest.TestCase):
    def test_parse_proc_meminfo(self) -> None:
        text = "MemTotal: 16384 kB\nMemAvailable: 4096 kB\n"
        parsed = vitals_monitor.parse_proc_meminfo(text)
        assert parsed is not None
        self.assertAlmostEqual(parsed["ram_total_mib"], 16.0, places=1)
        self.assertAlmostEqual(parsed["ram_used_mib"], 12.0, places=1)
        self.assertAlmostEqual(parsed["ram_used_pct"], 75.0, places=2)

        fallback = "MemTotal: 10240 kB\nMemFree: 2048 kB\nBuffers: 1024 kB\nCached: 2048 kB\n"
        parsed_fb = vitals_monitor.parse_proc_meminfo(fallback)
        assert parsed_fb is not None
        self.assertAlmostEqual(parsed_fb["ram_used_pct"], 50.0, places=2)

        self.assertIsNone(vitals_monitor.parse_proc_meminfo("MemFree: 100 kB\n"))
        self.assertIsNone(vitals_monitor.parse_proc_meminfo("MemTotal: 100 kB\n"))

    def test_breach_streak_and_opt_float(self) -> None:
        self.assertEqual(vitals_monitor.update_breach_streak(0, gpu_ok=True, reasons=["temp"]), 1)
        self.assertEqual(vitals_monitor.update_breach_streak(1, gpu_ok=False, reasons=[]), 1)
        self.assertEqual(vitals_monitor.update_breach_streak(1, gpu_ok=True, reasons=[]), 0)

        self.assertIsNone(vitals_monitor._opt_float("[N/A]", 2))
        self.assertIsNone(vitals_monitor._opt_float("Not Supported", 2))
        self.assertIsNone(vitals_monitor._opt_float("nan", 2))
        self.assertEqual(vitals_monitor._opt_float("67.345", 2), 67.34)

    def test_percentile_and_aggregate_metrics(self) -> None:
        self.assertEqual(vitals_monitor._percentile([], 95.0), 0.0)
        self.assertEqual(vitals_monitor._percentile([10.0], 95.0), 10.0)
        self.assertEqual(vitals_monitor._percentile([1.0, 2.0, 3.0, 4.0, 5.0], 95.0), 4.8)

        empty = vitals_monitor.aggregate_metrics([])
        self.assertEqual(empty["samples"], 0)
        self.assertEqual(empty["vram_used_mib"]["peak"], 0.0)

        rows = [
            {"vram_used_mib": 1000.0, "gpu_temp_c": 60.0, "power_draw_w": 150.0, "gpu_util_pct": 80.0, "ram_used_pct": 40.0},
            {"vram_used_mib": 3000.0, "gpu_temp_c": 70.0, "power_draw_w": 250.0, "gpu_util_pct": 90.0, "ram_used_pct": 60.0},
            {"vram_used_mib": None, "ram_used_pct": 50.0},
        ]
        agg = vitals_monitor.aggregate_metrics(rows)
        self.assertEqual(agg["samples"], 3)
        self.assertEqual(agg["gpu_samples"], 2)
        self.assertEqual(agg["ram_samples"], 3)
        self.assertEqual(agg["vram_used_mib"]["peak"], 3000.0)
        self.assertEqual(agg["vram_used_mib"]["mean"], 2000.0)
        self.assertEqual(agg["ram_used_pct"]["mean"], 50.0)


class TestFlashAttnShim(unittest.TestCase):
    def test_graceful_behavior_when_torch_absent(self) -> None:
        if _HAS_TORCH:
            self.skipTest("torch is installed in this environment")
        shim = _load_fresh_module("flash_attn_shim_notorch", BENCH_DIR / "flash_attn_shim.py")
        self.assertIsNone(shim.torch)
        self.assertFalse(shim._can_use_sageattn(None, None, None))
        with self.assertRaises(RuntimeError):
            shim.flash_attn_func(None, None, None)

    def test_sageattn_dtype_and_head_dim_guards(self) -> None:
        fake_torch, fake_f = _build_fake_torch_module()
        sdpa_calls: list[dict[str, object]] = []
        sage_calls: list[dict[str, object]] = []

        def fake_sdpa(q: object, k: object, v: object, **kw: object) -> object:
            sdpa_calls.append(kw)
            return ("sdpa", q)

        def fake_sage(q: object, k: object, v: object, **kw: object) -> object:
            sage_calls.append(kw)
            return ("sage", q)

        fake_f.scaled_dot_product_attention = fake_sdpa
        with mock.patch.dict(
            sys.modules,
            {"torch": fake_torch, "torch.nn": fake_torch.nn, "torch.nn.functional": fake_f},
        ):
            shim = _load_fresh_module("flash_attn_shim_stub", BENCH_DIR / "flash_attn_shim.py")
            shim._sageattn = fake_sage

            # Eligible: CUDA, bfloat16, matching heads, Lk >= 256, head_dim == 128
            qb = _FakeTensor((1, 8, 256, 128), dtype=fake_torch.bfloat16, is_cuda=True)
            kb = _FakeTensor((1, 8, 256, 128), dtype=fake_torch.bfloat16, is_cuda=True)
            vb = _FakeTensor((1, 8, 256, 128), dtype=fake_torch.bfloat16, is_cuda=True)
            self.assertEqual(shim._dispatch_sdpa_or_sage(qb, kb, vb)[0], "sage")
            self.assertEqual(len(sage_calls), 1)

            # Float32 must fall back to SDPA
            qf = _FakeTensor((1, 8, 256, 128), dtype=fake_torch.float32, is_cuda=True)
            kf = _FakeTensor((1, 8, 256, 128), dtype=fake_torch.float32, is_cuda=True)
            vf = _FakeTensor((1, 8, 256, 128), dtype=fake_torch.float32, is_cuda=True)
            self.assertEqual(shim._dispatch_sdpa_or_sage(qf, kf, vf)[0], "sdpa")

            # Unsupported head_dim (e.g. 80) must fall back to SDPA
            q80 = _FakeTensor((1, 8, 256, 80), dtype=fake_torch.float16, is_cuda=True)
            k80 = _FakeTensor((1, 8, 256, 80), dtype=fake_torch.float16, is_cuda=True)
            v80 = _FakeTensor((1, 8, 256, 80), dtype=fake_torch.float16, is_cuda=True)
            self.assertEqual(shim._dispatch_sdpa_or_sage(q80, k80, v80)[0], "sdpa")

            # CPU tensor must fall back to SDPA
            qcpu = _FakeTensor((1, 8, 256, 128), dtype=fake_torch.float16, is_cuda=False)
            kcpu = _FakeTensor((1, 8, 256, 128), dtype=fake_torch.float16, is_cuda=False)
            vcpu = _FakeTensor((1, 8, 256, 128), dtype=fake_torch.float16, is_cuda=False)
            self.assertEqual(shim._dispatch_sdpa_or_sage(qcpu, kcpu, vcpu)[0], "sdpa")

            # Mismatched dtype (fp16 vs bf16) must fall back to SDPA
            kbf = _FakeTensor((1, 8, 256, 128), dtype=fake_torch.bfloat16, is_cuda=True)
            qfp = _FakeTensor((1, 8, 256, 128), dtype=fake_torch.float16, is_cuda=True)
            vfp = _FakeTensor((1, 8, 256, 128), dtype=fake_torch.float16, is_cuda=True)
            self.assertEqual(shim._dispatch_sdpa_or_sage(qfp, kbf, vfp)[0], "sdpa")

            # Short sequence (Lk < 256) must fall back to SDPA
            ks = _FakeTensor((1, 8, 128, 128), dtype=fake_torch.float16, is_cuda=True)
            vs = _FakeTensor((1, 8, 128, 128), dtype=fake_torch.float16, is_cuda=True)
            self.assertEqual(shim._dispatch_sdpa_or_sage(qfp, ks, vs)[0], "sdpa")

            self.assertEqual(len(sage_calls), 1)
            self.assertEqual(len(sdpa_calls), 5)


class TestZingOptimGuards(unittest.TestCase):
    def test_padding_slice_and_sage_guards(self) -> None:
        fake_torch, fake_f = _build_fake_torch_module()
        seen_shapes: list[tuple[tuple[int, ...], tuple[int, ...], str]] = []

        def fake_sdpa(q: _FakeTensor, k: _FakeTensor, v: _FakeTensor, **_kw: object) -> _FakeTensor:
            seen_shapes.append((q.shape, k.shape, "sdpa"))
            return q

        def fake_sage(q: _FakeTensor, k: _FakeTensor, v: _FakeTensor, **_kw: object) -> _FakeTensor:
            seen_shapes.append((q.shape, k.shape, "sage"))
            return q

        fake_f.scaled_dot_product_attention = fake_sdpa
        with mock.patch.dict(
            sys.modules,
            {"torch": fake_torch, "torch.nn": fake_torch.nn, "torch.nn.functional": fake_f},
        ):
            zo = _load_fresh_module("zing_optim_stub", BENCH_DIR / "zing_optim.py")

            # Padded batch==1 input: total_q=10, active q_len=4; total_k=300, active k_len=260
            q = _FakeTensor((10, 8, 128), dtype=fake_torch.bfloat16, is_cuda=True, values=list(range(1, 11)))
            k = _FakeTensor((300, 8, 128), dtype=fake_torch.bfloat16, is_cuda=True, values=list(range(300)))
            v = _FakeTensor((300, 8, 128), dtype=fake_torch.bfloat16, is_cuda=True, values=list(range(300)))
            ql = _FakeTensor((1,), dtype=fake_torch.int32, is_cuda=False, values=[4])
            kl = _FakeTensor((1,), dtype=fake_torch.int32, is_cuda=False, values=[260])

            fn = zo._build_zero_sync_attention_varlen(sage_fn=fake_sage, assume_unpadded=False)
            out = fn(q, k, v, ql, kl, False)
            self.assertEqual(seen_shapes[-1], ((1, 8, 4, 128), (1, 8, 260, 128), "sage"))
            self.assertEqual(out._values[:4], [1, 2, 3, 4])
            self.assertEqual(out._values[4:], [0.0] * 6)

            # Float32 falls back to SDPA even with Lk >= 256 and head_dim=128
            qf = _FakeTensor((4, 8, 128), dtype=fake_torch.float32, is_cuda=True, values=[1, 2, 3, 4])
            kf = _FakeTensor((260, 8, 128), dtype=fake_torch.float32, is_cuda=True, values=list(range(260)))
            vf = _FakeTensor((260, 8, 128), dtype=fake_torch.float32, is_cuda=True, values=list(range(260)))
            fn(qf, kf, vf, ql, kl, False)
            self.assertEqual(seen_shapes[-1], ((1, 8, 4, 128), (1, 8, 260, 128), "sdpa"))

            # Unsupported head_dim falls back to SDPA
            qbad = _FakeTensor((4, 8, 80), dtype=fake_torch.bfloat16, is_cuda=True, values=[1, 2, 3, 4])
            kbad = _FakeTensor((260, 8, 80), dtype=fake_torch.bfloat16, is_cuda=True, values=list(range(260)))
            vbad = _FakeTensor((260, 8, 80), dtype=fake_torch.bfloat16, is_cuda=True, values=list(range(260)))
            fn(qbad, kbad, vbad, ql, kl, False)
            self.assertEqual(seen_shapes[-1], ((1, 8, 4, 80), (1, 8, 260, 80), "sdpa"))

            # Zero active length returns zeros without dispatching
            prev_len = len(seen_shapes)
            qzero = _FakeTensor((1,), dtype=fake_torch.int32, is_cuda=False, values=[0])
            zout = fn(q, k, v, qzero, kl, False)
            self.assertEqual(len(seen_shapes), prev_len)
            self.assertEqual(zout._values, [0.0] * 10)

            # Out-of-bounds length fails closed
            qoob = _FakeTensor((1,), dtype=fake_torch.int32, is_cuda=False, values=[99])
            with self.assertRaises(ValueError):
                fn(q, k, v, qoob, kl, False)


class TestRunEvalHelpers(unittest.TestCase):
    def test_assert_gpu_idle_vram_fails_closed(self) -> None:
        with mock.patch.object(run_eval.subprocess, "run", side_effect=OSError("nvidia-smi missing")):
            with self.assertRaises(RuntimeError) as ctx:
                run_eval.assert_gpu_idle_vram("test_phase", max_idle_mib=3500.0, wait_s=0.01)
            self.assertIn("persistent nvidia-smi failure", str(ctx.exception))

        timeout_err = subprocess.TimeoutExpired(cmd=["nvidia-smi"], timeout=5)
        with mock.patch.object(run_eval.subprocess, "run", side_effect=timeout_err):
            with self.assertRaises(RuntimeError):
                run_eval.assert_gpu_idle_vram("test_timeout", max_idle_mib=3500.0, wait_s=0.01)

        bad_proc = subprocess.CompletedProcess(args=["nvidia-smi"], returncode=0, stdout="not-a-number\n", stderr="")
        with mock.patch.object(run_eval.subprocess, "run", return_value=bad_proc):
            with self.assertRaises(RuntimeError):
                run_eval.assert_gpu_idle_vram("test_parse", max_idle_mib=3500.0, wait_s=0.01)

        # Transient failure followed by valid idle reading succeeds
        ok_proc = subprocess.CompletedProcess(args=["nvidia-smi"], returncode=0, stdout="2048\n", stderr="")
        with mock.patch.object(run_eval.subprocess, "run", side_effect=[timeout_err, ok_proc]):
            self.assertEqual(run_eval.assert_gpu_idle_vram("test_recover", max_idle_mib=3500.0, wait_s=1.0), 2048.0)

    def test_exit_code_logic(self) -> None:
        self.assertEqual(run_eval._compute_run_exit_code("gpu", 4, {}, False), 0)
        self.assertEqual(run_eval._compute_run_exit_code("gpu", 0, {}, False), 1)
        self.assertEqual(run_eval._compute_run_exit_code("gpu", 4, {"flashworld": "boom"}, False), 1)
        self.assertEqual(run_eval._compute_run_exit_code("gpu", 4, {"flashworld": "boom"}, True), 0)
        self.assertEqual(run_eval._compute_run_exit_code("local-cpu", 2, {"x": "y"}, False), 0)

    def test_report_markdown_formatting_and_precision(self) -> None:
        hw = run_eval.HardwareProfile(
            device="cpu",
            gpu_name="test-cpu",
            compute_capability=None,
            vram_gib=0.0,
            precision_mode="cpu-sim",
            skip_cutlass_source_compile=True,
            zing_attn_flags=[],
        )
        thresholds = {
            "gate1_returnGazeCosineMin": 0.85,
            "gate2_actionDirectionsRequired": 4,
            "gate3_sharpnessRetentionMin": 0.65,
            "gate5_maxBf16VramGib": 28.0,
            "gate5_maxSetupSeconds": 720.0,
        }
        summary = {
            "executed_at": "2026-12-25T00:00:00+00:00",
            "passed_cells": 1,
            "total_cells": 2,
            "rubric_thresholds": thresholds,
            "by_model": {
                "zing-0.5": {
                    "total": 2,
                    "passed": 1,
                    "status": "FAIL",
                    "mean_fps": 22.5,
                    "mean_ttff_ms": 1425.3,
                    "mean_setup_seconds": 12.34,
                    "mean_return_cosine": 0.8812,
                    "mean_action_dirs": 4.0,
                    "mean_sharpness_retention": 0.7654,
                    "max_peak_vram_gib": 20.12,
                    "gate_counts": {
                        "gate1_return_gaze_permanence": 2,
                        "gate2_action_fidelity": 2,
                        "gate3_style_durability": 1,
                        "gate4_steering_and_occupant": 2,
                        "gate5_5090_portability": 2,
                    },
                }
            },
            "by_preset": {
                "chiaroscuro-oil-impasto": {
                    "total": 2,
                    "mean_sharpness_retention": 0.7654,
                    "mean_return_cosine": 0.8812,
                }
            },
        }
        phase_errors = {
            "flashworld": "RuntimeError: cli.py exited 1\nLast output (x.log):\n```log\nOOM\n```"
        }
        with tempfile.TemporaryDirectory() as tmp:
            out_path = Path(tmp) / "report.md"
            run_eval.write_markdown_report(out_path, "gpu", hw, summary, [], phase_errors, thresholds=thresholds)
            md = out_path.read_text(encoding="utf-8")

        self.assertIn("## Rubric Thresholds", md)
        self.assertIn("Mean TTFF (ms)", md)
        self.assertIn("Mean Setup (s)", md)
        self.assertIn("| `zing-0.5` | FAIL | 1/2 |", md)
        self.assertIn("0.7654", md)
        self.assertIn("| Art Preset | Cells | Mean Sharpness Retention (>=0.65) |", md)
        self.assertIn("| `chiaroscuro-oil-impasto` | 2 | 0.7654 | 0.8812 |", md)
        self.assertIn("<details>", md)
        self.assertIn("````text", md)
        self.assertNotIn("- **`flashworld`:** `", md)

    def test_parser_help_and_groups(self) -> None:
        parser = run_eval.build_parser()
        help_text = parser.format_help()
        collapsed = " ".join(help_text.split()).replace("eval- matrix.json", "eval-matrix.json")
        self.assertIn("Modes:", help_text)
        self.assertIn("Watchdog & Safety Controls", help_text)
        self.assertIn("--allow-partial", help_text)
        self.assertIn("(default: eval-matrix.json)", collapsed)
        self.assertIn("(default: 0.86)", collapsed)
        for action in parser._actions:
            if action.dest == "help":
                continue
            self.assertTrue(action.help, f"Missing help text for {action.dest}")

    def test_validate_colab_window_inputs(self) -> None:
        required = (*run_eval._RUNNER_MODULES, "run_eval.py", "eval-matrix.json")
        verified = run_eval.validate_colab_window_inputs(BENCH_DIR / "colab-window.toml", BENCH_DIR, required)
        self.assertIn("ws_worker.py", verified)
        self.assertIn("zing_optim.py", verified)

        with tempfile.TemporaryDirectory() as tmp:
            bad_toml = Path(tmp) / "colab-window.toml"
            bad_toml.write_text('[inputs]\nroot = "."\nfiles = [{ src = "missing.py", dst = "missing.py" }]\n', encoding="utf-8")
            with self.assertRaises(FileNotFoundError):
                run_eval.validate_colab_window_inputs(bad_toml, Path(tmp), ("missing.py",))

    def test_list_cells_filtering_and_zero_writes(self) -> None:
        script = BENCH_DIR / "run_eval.py"
        matrix = BENCH_DIR / "eval-matrix.json"
        with tempfile.TemporaryDirectory() as empty_cwd:
            proc = subprocess.run(
                [
                    sys.executable,
                    str(script),
                    "--list-cells",
                    "--matrix",
                    str(matrix),
                    "--phases",
                    "zing",
                    "--max-cells",
                    "2",
                ],
                cwd=empty_cwd,
                capture_output=True,
                text=True,
                timeout=30,
            )
            self.assertEqual(proc.returncode, 0, msg=proc.stderr)
            self.assertEqual(list(Path(empty_cwd).iterdir()), [])
            rows = json.loads(proc.stdout)
            self.assertIsInstance(rows, list)
            self.assertEqual(len(rows), 2)
            expected_keys = {
                "cellId",
                "modelId",
                "paradigm",
                "license",
                "roomId",
                "artPresetId",
                "prompt_chars",
                "githubCommit",
            }
            for row in rows:
                self.assertEqual(set(row.keys()), expected_keys)
                self.assertEqual(row["modelId"], "zing-0.5")
                self.assertEqual(len(row["githubCommit"]), 40)

            iris_proc = subprocess.run(
                [sys.executable, str(script), "--list-cells", "--matrix", str(matrix), "--phases", "iris,flashworld"],
                cwd=empty_cwd,
                capture_output=True,
                text=True,
                timeout=30,
            )
            self.assertEqual(iris_proc.returncode, 0, msg=iris_proc.stderr)
            self.assertEqual(list(Path(empty_cwd).iterdir()), [])
            iris_rows = json.loads(iris_proc.stdout)
            self.assertGreater(len(iris_rows), 0)
            self.assertEqual({r["modelId"] for r in iris_rows}, {"abot-world-0.5-iris-5b", "flashworld"})

    def test_out_dir_isolates_validate_setup_and_local_cpu(self) -> None:
        script = BENCH_DIR / "run_eval.py"
        matrix = BENCH_DIR / "eval-matrix.json"
        with tempfile.TemporaryDirectory() as root_tmp:
            empty_cwd = Path(root_tmp) / "cwd"
            empty_cwd.mkdir()
            setup_out = Path(root_tmp) / "setup_out"
            cpu_out = Path(root_tmp) / "cpu_out"

            p_setup = subprocess.run(
                [
                    sys.executable,
                    str(script),
                    "--mode",
                    "validate-setup",
                    "--matrix",
                    str(matrix),
                    "--out-dir",
                    str(setup_out),
                    "--json-summary",
                ],
                cwd=empty_cwd,
                capture_output=True,
                text=True,
                timeout=30,
            )
            self.assertEqual(p_setup.returncode, 0, msg=p_setup.stderr)
            self.assertEqual(list(empty_cwd.iterdir()), [])
            self.assertTrue((setup_out / "setup.log").exists())
            self.assertTrue((setup_out / "bundle_out" / "setup.log").exists())
            setup_json = json.loads(p_setup.stdout)
            self.assertEqual(setup_json["output_dir"], str(setup_out.resolve()))
            self.assertEqual(setup_json["exit_code"], 0)
            self.assertIn("[validate-setup] OK:", p_setup.stderr)

            p_cpu = subprocess.run(
                [
                    sys.executable,
                    str(script),
                    "--mode",
                    "local-cpu",
                    "--matrix",
                    str(matrix),
                    "--max-cells",
                    "2",
                    "--out-dir",
                    str(cpu_out),
                    "--json-summary",
                ],
                cwd=empty_cwd,
                capture_output=True,
                text=True,
                timeout=30,
            )
            self.assertEqual(p_cpu.returncode, 0, msg=p_cpu.stderr)
            self.assertEqual(list(empty_cwd.iterdir()), [])
            for rel in (
                "progress",
                "artifacts",
                "cell_results.jsonl",
                "phase_errors.json",
                "eval_summary.json",
                "report.md",
                "bundle_out/eval_summary.json",
                "bundle_out/cell_results.jsonl",
                "bundle_out/report.md",
                "bundle_out/phase_errors.json",
            ):
                self.assertTrue((cpu_out / rel).exists(), msg=f"Missing {rel} in out_dir")
            cpu_json = json.loads(p_cpu.stdout)
            self.assertEqual(cpu_json["output_dir"], str(cpu_out.resolve()))
            self.assertEqual(cpu_json["exit_code"], 0)
            self.assertEqual(cpu_json["total_cells"], 2)
            self.assertIn("[run_eval] Complete (local-cpu):", p_cpu.stderr)

    def test_missing_mode_still_errors(self) -> None:
        script = BENCH_DIR / "run_eval.py"
        proc = subprocess.run(
            [sys.executable, str(script)],
            capture_output=True,
            text=True,
            timeout=15,
        )
        self.assertNotEqual(proc.returncode, 0)
        self.assertIn("--mode", proc.stderr)


class TestGpuFlashworldHelpers(unittest.TestCase):
    def test_clear_stale_cell_artifacts(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            in_dir = root / "flash_inputs"
            out_dir = root / "flash_outputs"
            in_dir.mkdir()
            out_dir.mkdir()
            (in_dir / "old.json").write_text("{}", encoding="utf-8")
            stale_cell = out_dir / "cell-a"
            stale_cell.mkdir()
            (stale_cell / "video.mp4").write_bytes(b"stale")
            (stale_cell / "scene.spz").write_bytes(b"stale")
            other_cell = out_dir / "cell-b"
            other_cell.mkdir()
            (other_cell / "video.mp4").write_bytes(b"keep")

            scene_dir = gpu_flashworld.clear_stale_cell_artifacts(in_dir, out_dir, "cell-a")
            self.assertEqual(scene_dir, stale_cell)
            self.assertEqual(list(in_dir.glob("*.json")), [])
            self.assertFalse(stale_cell.exists())
            self.assertTrue((other_cell / "video.mp4").exists())

    def test_detect_image_mime_and_pilot_gate(self) -> None:
        self.assertEqual(gpu_flashworld._detect_image_mime(b"\x89PNG\r\n\x1a\n123"), "image/png")
        self.assertEqual(gpu_flashworld._detect_image_mime(b"\xff\xd8\xff\xe0"), "image/jpeg")
        self.assertEqual(gpu_flashworld._detect_image_mime(b"RIFF1234WEBP"), "image/webp")
        self.assertEqual(gpu_flashworld._detect_image_mime(b"unknown", ".jpg"), "image/jpeg")

        self.assertFalse(gpu_flashworld.evaluate_pilot_gate(-1.0, 50.0, 28500.0, 80.0))
        self.assertTrue(
            gpu_flashworld.evaluate_pilot_gate(-1.0, 50.0, 28500.0, 80.0, allow_missing_telemetry=True)
        )
        self.assertTrue(gpu_flashworld.evaluate_pilot_gate(20000.0, 70.0, 28500.0, 80.0))
        self.assertFalse(gpu_flashworld.evaluate_pilot_gate(29000.0, 70.0, 28500.0, 80.0))


class TestMetricsCv(unittest.TestCase):
    def test_metrics_cv_parses_and_exposes_api(self) -> None:
        src = (BENCH_DIR / "metrics_cv.py").read_text(encoding="utf-8")
        compile(src, str(BENCH_DIR / "metrics_cv.py"), "exec")
        self.assertIn("def score_video_file(", src)

    @unittest.skipUnless(_HAS_NUMPY and _HAS_CV2, "numpy and cv2 required for pixel-level metrics_cv tests")
    def test_metrics_cv_math(self) -> None:
        import numpy as np
        import metrics_cv

        img = np.full((36, 64, 3), 128, dtype=np.uint8)
        self.assertAlmostEqual(metrics_cv._cosine_rgb_64x36(img, img), 1.0, places=5)
        zeros = np.zeros((36, 64, 3), dtype=np.uint8)
        self.assertEqual(metrics_cv._cosine_rgb_64x36(img, zeros), 0.0)
        self.assertAlmostEqual(metrics_cv._laplacian_sharpness(img), 0.0, places=5)
        self.assertAlmostEqual(metrics_cv._mean_saturation(img), 0.0, places=5)


if __name__ == "__main__":
    unittest.main()
