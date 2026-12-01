"""Bounded WebSocket framing and stateless permessage-deflate (RFC 6455/7692)."""
from __future__ import annotations

import base64
import hashlib
import json
import struct
import threading
import zlib

MAX_MESSAGE = 400_000
GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"


def handshake(headers):
    if headers.get("Upgrade", "").lower() != "websocket":
        raise ValueError("WebSocket upgrade required")
    if "upgrade" not in {v.strip().lower() for v in headers.get("Connection", "").split(",")}:
        raise ValueError("Connection upgrade required")
    if headers.get("Sec-WebSocket-Version") != "13":
        raise ValueError("Unsupported WebSocket version")
    key = headers.get("Sec-WebSocket-Key", "")
    if len(base64.b64decode(key, validate=True)) != 16:
        raise ValueError("Invalid WebSocket key")
    accept = base64.b64encode(hashlib.sha1((key + GUID).encode("ascii")).digest()).decode("ascii")
    # Always reset both dictionaries: reconnects and independent messages never
    # depend on older compressed state, and memory stays bounded.
    compressed = any(
        value.strip().split(";", 1)[0] == "permessage-deflate"
        for value in headers.get("Sec-WebSocket-Extensions", "").split(",")
    )
    return accept, compressed


class WebSocket:
    def __init__(self, reader, socket, compressed=False):
        self.reader, self.socket, self.compressed = reader, socket, compressed
        self.write_lock = threading.Lock()
        self.fragments = None
        self.fragment_compressed = False

    def exact(self, size):
        chunks = bytearray()
        while len(chunks) < size:
            chunk = self.reader.read(size - len(chunks))
            if not chunk:
                raise EOFError("WebSocket closed")
            chunks.extend(chunk)
        return bytes(chunks)

    def send(self, opcode, payload=b"", compressed=False):
        first = 0x80 | opcode | (0x40 if compressed else 0)
        size = len(payload)
        header = bytes((first, size)) if size < 126 else (
            bytes((first, 126)) + struct.pack("!H", size) if size <= 65535
            else bytes((first, 127)) + struct.pack("!Q", size)
        )
        with self.write_lock:
            self.socket.sendall(header + payload)

    def send_json(self, event, data):
        raw = json.dumps({"event": event, "data": data}, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        compressed = self.compressed and len(raw) >= 128
        if compressed:
            compressor = zlib.compressobj(level=3, wbits=-15)
            raw = (compressor.compress(raw) + compressor.flush(zlib.Z_SYNC_FLUSH))[:-4]
        self.send(1, raw, compressed)

    def receive(self):
        first, second = self.exact(2)
        final, opcode, compressed = bool(first & 128), first & 15, bool(first & 64)
        if first & 48 or not second & 128 or (compressed and not self.compressed):
            raise ValueError("Invalid WebSocket frame flags")
        size = second & 127
        if size == 126:
            size = struct.unpack("!H", self.exact(2))[0]
        elif size == 127:
            size = struct.unpack("!Q", self.exact(8))[0]
        if size > MAX_MESSAGE:
            raise ValueError("WebSocket message too large")
        if opcode >= 8 and (not final or compressed or size > 125):
            raise ValueError("Invalid WebSocket control frame")
        mask = self.exact(4)
        raw = self.exact(size)
        raw = bytes(value ^ mask[i % 4] for i, value in enumerate(raw))
        if opcode == 8:
            self.send(8, b"\x03\xe8")
            raise EOFError("WebSocket closed")
        if opcode == 9:
            self.send(10, raw)
            return None
        if opcode == 10:
            return None
        if opcode == 1:
            if self.fragments is not None:
                raise ValueError("Interleaved WebSocket messages")
            self.fragments = bytearray()
            self.fragment_compressed = compressed
        elif opcode != 0 or self.fragments is None or compressed:
            raise ValueError("Unsupported WebSocket frame")
        self.fragments.extend(raw)
        if len(self.fragments) > MAX_MESSAGE:
            raise ValueError("WebSocket message too large")
        if not final:
            return None
        raw, self.fragments = bytes(self.fragments), None
        if self.fragment_compressed:
            decoder = zlib.decompressobj(wbits=-15)
            raw = decoder.decompress(raw + b"\x00\x00\xff\xff", MAX_MESSAGE + 1)
            if decoder.unconsumed_tail or len(raw) > MAX_MESSAGE:
                raise ValueError("Inflated WebSocket message too large")
        value = json.loads(raw.decode("utf-8"))
        if not isinstance(value, dict):
            raise ValueError("Expected a WebSocket object")
        return value
