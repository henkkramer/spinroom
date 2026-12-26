"""One paced, in-memory stream from an on-demand Squeezelite endpoint."""
import ctypes as c
import os
import re
import select
import socket
import stat
import struct
import subprocess
import time

RATE = 48000
SAMPLES = RATE // 50
SIZE = SAMPLES * 2 * 2
SILENCE = bytes(SIZE)
PATH = "/run/spinroom/listen.sock"


class Opus:
    def __init__(self):
        lib = self.lib = c.CDLL("libopus.so.0")
        lib.opus_encoder_create.restype = c.c_void_p
        lib.opus_encoder_create.argtypes = [c.c_int, c.c_int, c.c_int, c.POINTER(c.c_int)]
        lib.opus_encoder_ctl.argtypes = [c.c_void_p, c.c_int]
        lib.opus_encode.argtypes = [c.c_void_p, c.c_char_p, c.c_int, c.c_void_p, c.c_int]
        lib.opus_encoder_destroy.argtypes = [c.c_void_p]
        lib.opus_encoder_destroy.restype = None
        err = c.c_int()
        self.encoder = lib.opus_encoder_create(RATE, 2, 2049, c.byref(err))
        if err.value or not self.encoder:
            raise RuntimeError("Encoder unavailable")
        self.output = c.create_string_buffer(1500)
        # Bitrate and complexity. One encoder per connected listener.
        for key, value in [(4002, 160000), (4010, 4)]:
            if lib.opus_encoder_ctl(self.encoder, key, c.c_int(value)):
                self.close()
                raise RuntimeError("Encoder setup failed")

    def packet(self, pcm):
        n = self.lib.opus_encode(self.encoder, pcm, SAMPLES, self.output, len(self.output))
        if n < 1:
            raise RuntimeError("Encoding failed")
        return self.output.raw[:n]

    def close(self):
        if self.encoder:
            self.lib.opus_encoder_destroy(self.encoder)
            self.encoder = None


def command():
    mac = os.environ["PLAYER_MAC"]
    if not re.fullmatch(r"[0-9a-fA-F][26aAeE](:[0-9a-fA-F]{2}){5}", mac):
        raise ValueError("Set a unique locally administered unicast PLAYER_MAC")
    # Local Roon Server only. Stdout has no format headers. Force one actual
    # sample rate with SoX resampling, including when a source changes rate.
    return ["/usr/bin/squeezelite", "-s", "127.0.0.1", "-m", mac,
            "-n", os.environ.get("PLAYER_NAME", "Spinroom Remote"),
            "-o", "-", "-a", "16", "-c", "flac,pcm", "-r", "48000-48000",
            "-u", "m", "-Z", "48000"]


def pump(conn, pipe, encoder):
    # Stdout has no hardware clock. Only consume a frame at its deadline,
    # including when buffering. Never drain it flat out into networking.
    frame = bytearray()
    due = time.monotonic()
    quiet = 0
    while True:
        readable, _, _ = select.select([conn, pipe], [], [], 4)
        if conn in readable or not readable:
            return
        more = os.read(pipe.fileno(), SIZE - len(frame))
        if not more:
            return
        frame.extend(more)
        if len(frame) < SIZE:
            continue
        now = time.monotonic()
        if due > now:
            time.sleep(due - now)
        due = max(now - 0.020, due) + 0.020
        quiet = quiet + 1 if frame == SILENCE else 0
        # A few zeros drain the previous packet. Idle time sends no media.
        if quiet == 1 or (quiet > 8 and quiet % 50 == 0):
            conn.sendall(b"\0\0")
        if quiet <= 8:
            payload = encoder.packet(bytes(frame)) if encoder else frame
            conn.sendall(struct.pack("!H", len(payload)) + payload)
        frame.clear()


def listen(conn, cmd):
    conn.settimeout(2)
    fmt = bytearray()
    while len(fmt) < 4:
        data = conn.recv(4 - len(fmt))
        if not data:
            return
        fmt.extend(data)
    if fmt not in (b"opus", b"s16l"):
        return
    conn.setsockopt(socket.SOL_SOCKET, socket.SO_SNDBUF, SIZE * 3)
    conn.settimeout(0.5)
    encoder = Opus() if fmt == b"opus" else None
    try:
        # Never route PCM or track information to Docker logs.
        with subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                              stderr=subprocess.DEVNULL, bufsize=0, pipesize=4096) as player:
            try:
                pump(conn, player.stdout, encoder)
            finally:
                player.terminate()
                try:
                    player.wait(0.5)
                except subprocess.TimeoutExpired:
                    player.kill()
    finally:
        if encoder:
            encoder.close()


def serve():
    os.umask(0o077)
    cmd = command()
    if os.path.lexists(PATH):
        if not stat.S_ISSOCK(os.lstat(PATH).st_mode):
            raise RuntimeError("Unexpected socket path")
        os.unlink(PATH)
    with socket.socket(socket.AF_UNIX) as server:
        server.bind(PATH)
        server.listen(1)
        while True:
            conn, _ = server.accept()
            with conn:
                try:
                    listen(conn, cmd)
                except (OSError, RuntimeError) as error:
                    print("Receiver disconnected:", type(error).__name__, flush=True)


if __name__ == "__main__":
    serve()
