"""Exercise compressed WebSockets, backpressure, and the public relay."""
from __future__ import annotations
import argparse
import base64
import hashlib
import io
import json
import os
import socket
import ssl
import statistics
import struct
import threading
import time
import unittest
import urllib.request
import zlib
from urllib.parse import urlsplit

from realtime import GUID, MAX_MESSAGE, WebSocket
from server import GameServer, Handler


def frame(raw, opcode=1, final=True, compressed=False, masked=True):
    mask = b"test"
    size = len(raw)
    first = (128 if final else 0) | (64 if compressed else 0) | opcode
    flag = 128 if masked else 0
    header = bytes((first, flag | size)) if size < 126 else (
        bytes((first, flag | 126)) + struct.pack("!H", size) if size <= 65535
        else bytes((first, flag | 127)) + struct.pack("!Q", size))
    return header + (mask + bytes(v ^ mask[i % 4] for i, v in enumerate(raw)) if masked else raw)


def deflate(raw):
    compressor = zlib.compressobj(wbits=-15)
    return (compressor.compress(raw) + compressor.flush(zlib.Z_SYNC_FLUSH))[:-4]


class FramingTests(unittest.TestCase):
    def wire(self, raw, compressed=False):
        return WebSocket(io.BytesIO(raw), type("Sink", (), {"sendall": lambda self, raw: None})(), compressed)

    def test_fragmented_message_and_interleaved_ping(self):
        raw = frame(b'{"op":', final=False) + frame(b"ping", opcode=9) + frame(b'"heartbeat"}', opcode=0)
        wire = self.wire(raw)
        self.assertIsNone(wire.receive())
        self.assertIsNone(wire.receive())
        self.assertEqual(wire.receive(), {"op": "heartbeat"})

    def test_stateless_compression_and_inflation_limit(self):
        payload = json.dumps({"op": "state", "data": {"repeated": "abc" * 1000}}).encode()
        raw = frame(deflate(payload), compressed=True)
        wire = self.wire(raw + raw, True)
        self.assertEqual(wire.receive(), json.loads(payload))
        self.assertEqual(wire.receive(), json.loads(payload))
        bomb = deflate(b" " * (MAX_MESSAGE + 10000))
        with self.assertRaises(ValueError):
            self.wire(frame(bomb, compressed=True), True).receive()

    def test_unmasked_and_oversized_frames_are_rejected(self):
        with self.assertRaises(ValueError):
            self.wire(frame(b"{}", masked=False)).receive()
        raw = bytes((129, 255)) + struct.pack("!Q", MAX_MESSAGE + 1)
        with self.assertRaises(ValueError):
            self.wire(raw).receive()


class Client:
    def __init__(self, base, credentials):
        target = urlsplit(base)
        self.sock = socket.create_connection((target.hostname, target.port or (443 if target.scheme == "https" else 80)), 30)
        if target.scheme == "https":
            self.sock = ssl.create_default_context().wrap_socket(self.sock, server_hostname=target.hostname)
        self.reader = self.sock.makefile("rb")
        self.stopped = threading.Event()
        self.send_lock = threading.Lock()
        self.heartbeat = None
        self.compressed = False
        self.wire_bytes = 0
        key = base64.b64encode(os.urandom(16)).decode()
        path = f"/api/rooms/{credentials['room']}/socket?token={credentials['token']}"
        request = (f"GET {path} HTTP/1.1\r\nHost: {target.netloc}\r\nUpgrade: websocket\r\n"
                   f"Connection: Upgrade\r\nSec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n"
                   "Sec-WebSocket-Extensions: permessage-deflate; client_max_window_bits\r\n\r\n")
        self.sock.sendall(request.encode())
        status = self.reader.readline().decode().strip()
        if " 101 " not in status:
            self.close()
            raise RuntimeError("WebSocket handshake failed: " + status)
        headers = {}
        while True:
            line = self.reader.readline()
            if line == b"\r\n":
                break
            if not line:
                raise RuntimeError("Incomplete WebSocket handshake")
            name, value = line.decode().split(":", 1)
            headers[name.lower()] = value.strip()
        expected = base64.b64encode(hashlib.sha1((key + GUID).encode()).digest()).decode()
        assert headers.get("sec-websocket-accept") == expected
        self.compressed = "permessage-deflate" in headers.get("sec-websocket-extensions", "")
        self.hello = self.event("hello")
        def keep_alive():
            while not self.stopped.wait(3):
                try:
                    self.send("heartbeat", {})
                except OSError:
                    return
        self.heartbeat = threading.Thread(target=keep_alive, daemon=True)
        self.heartbeat.start()

    def exact(self, size):
        raw = self.reader.read(size)
        if len(raw) != size:
            raise RuntimeError("Public WebSocket ended early")
        self.wire_bytes += size
        return raw

    def send(self, operation, data):
        raw = json.dumps({"op": operation, "data": data}, separators=(",", ":")).encode()
        compressed = self.compressed and len(raw) >= 128
        if compressed:
            raw = deflate(raw)
        with self.send_lock:
            self.sock.sendall(frame(raw, compressed=compressed))

    def event(self, expected):
        while True:
            first, second = self.exact(2)
            size = second & 127
            if size == 126:
                size = struct.unpack("!H", self.exact(2))[0]
            elif size == 127:
                size = struct.unpack("!Q", self.exact(8))[0]
            raw = self.exact(size)
            opcode = first & 15
            if opcode == 9:
                with self.send_lock:
                    self.sock.sendall(frame(raw, opcode=10))
                continue
            if opcode == 8:
                raise RuntimeError("Public WebSocket closed")
            assert opcode == 1 and not second & 128
            if first & 64:
                decoder = zlib.decompressobj(wbits=-15)
                raw = decoder.decompress(raw + b"\x00\x00\xff\xff")
            packet = json.loads(raw)
            if packet["event"] == "failure":
                raise RuntimeError("Relay rejected a test message: " + str(packet["data"]["status"]))
            if packet["event"] == expected:
                return packet["data"]

    def close(self):
        self.stopped.set()
        if self.heartbeat is not None:
            self.heartbeat.join(timeout=1)
        try:
            self.sock.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass
        self.reader.close()
        self.sock.close()


def run(base):
    def post(path, data):
        req = urllib.request.Request(base + path, data=json.dumps(data).encode(),
                                     headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=30) as response:
            return json.load(response)

    host = post("/api/rooms", {})
    path = "/api/rooms/" + host["room"]
    clients = []
    try:
        try:
            Client(base, {**host, "token": "invalid-token"})
            raise AssertionError("Unauthenticated WebSocket was accepted")
        except RuntimeError as exc:
            assert "403" in str(exc)
        h = Client(base, host)
        clients.append(h)
        guest = post(path + "/join", {})
        g = Client(base, guest)
        clients.append(g)
        assert g.hello["connected"] == [True, True]
        match = g.hello["match"]
        while h.event("room")["connected"] != [True, True]:
            pass
        h.send("signal", {"match": match, "signal": {"id": "test-negotiation", "description": {"type": "offer", "sdp": "v=0"}}})
        offered = g.event("signal")
        assert offered["stream"] == h.hello["stream"] and offered["signal"]["description"]["type"] == "offer"
        g.send("signal", {"match": match, "signal": {"id": "test-negotiation", "description": {"type": "answer", "sdp": "v=0"}}})
        answered = h.event("signal")
        assert answered["stream"] == g.hello["stream"] and answered["signal"]["description"]["type"] == "answer"
        invalid = urllib.request.Request(base + path + "/signal",
            data=json.dumps({"token": guest["token"], "stream": g.hello["stream"], "match": match,
                             "signal": {"id": "test", "description": {"type": "offer", "sdp": "v=0"}}}).encode(),
            headers={"Content-Type": "application/json"})
        try:
            urllib.request.urlopen(invalid, timeout=30)
            raise AssertionError("A guest cannot impersonate a host offer")
        except urllib.error.HTTPError as exc:
            assert exc.code == 400
            exc.close()
        print("PASS: authenticated offer/answer exchange and role validation.", flush=True)
        ws_times, http_times = [], []
        sequence = 0
        for transport in ("http", "ws"):
            for _ in range(3 if transport == "http" else 12):
                sequence += 1
                data = {"match": match, "action": "left", "sequence": sequence}
                started = time.monotonic()
                if transport == "ws":
                    g.send("input", data)
                else:
                    post(path + "/input", {**data, "token": guest["token"], "stream": g.hello["stream"]})
                incoming = h.event("input")
                assert incoming["sequence"] == sequence and incoming["action"] == "left"
                (ws_times if transport == "ws" else http_times).append((time.monotonic() - started) * 1000)
        print(f"Input forwarding median: HTTP {statistics.median(http_times):.1f} ms; "
              f"WebSocket {statistics.median(ws_times):.1f} ms (12 ordered inputs).", flush=True)

        snapshot = {"players": [{"board": {"blocks": [
            {"id": i + p * 1000, "name": "T", "size": 22, "x": i % 20 * 22,
             "y": i // 20 * 22, "angle": 0, "color": "#f4ca44", "ice": False, "ballast": False}
            for i in range(60)]}} for p in range(2)], "status": "playing", "paused": False}
        h.send("state", {"match": match, "sequence": 1, "snapshot": {**snapshot, "testFrame": 1}})
        first = g.event("state")
        assert first["snapshot"]["testFrame"] == 1
        while h.event("sent")["sequence"] != 1:
            pass
        # Guest deliberately does not acknowledge the first displayed frame.
        # A slow receiver must get the newest state, without replaying a backlog.
        for number in range(2, 42):
            h.send("state", {"match": match, "sequence": number, "snapshot": {**snapshot, "testFrame": number}})
        while h.event("sent")["sequence"] != 41:
            pass
        before = g.wire_bytes
        g.send("viewed", {"serial": first["serial"]})
        latest = g.event("state")
        assert latest["snapshot"]["testFrame"] == 41, "slow guest received stale queued frames"
        encoded = len(json.dumps({"event": "state", "data": latest}, ensure_ascii=False, separators=(",", ":")).encode())
        transmitted = g.wire_bytes - before
        print(f"Slow receiver: skipped 39 obsolete states. Representative 120-block frame: "
              f"{encoded} JSON bytes -> {transmitted} wire bytes "
              f"({round((1 - transmitted / encoded) * 100)}% smaller; compression={g.compressed}).", flush=True)
        g.send("viewed", {"serial": latest["serial"]})
        # Reconnect preserves the newest snapshot and seat.
        g.close()
        clients.remove(g)
        g = Client(base, guest)
        clients.append(g)
        assert g.hello["snapshot"]["testFrame"] == 41 and g.hello["match"] == match
        print("PASS: compressed state, ordered controls, bounded queue, authentication and reconnect.", flush=True)
    finally:
        try:
            post(path + "/leave", {"token": host["token"]})
        finally:
            for client in clients:
                client.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--url")
    args = parser.parse_args()
    if args.url:
        run(args.url.rstrip("/"))
    else:
        unittest.main(argv=["verify_realtime"], exit=False)
        with GameServer(("127.0.0.1", 0), Handler) as server:
            threading.Thread(target=server.serve_forever, daemon=True).start()
            try:
                run(f"http://127.0.0.1:{server.server_port}")
            finally:
                server.shutdown()
