"""Offline receiver and codec checks. Run with python3 -IB tests/receiver.py."""
import ctypes as c
import math
import os
from pathlib import Path
import runpy
import socket
import struct
import sys
import threading
import time

src = Path(__file__).resolve().parent.parent / "audio" / "receiver.py"
r = runpy.run_path(str(src if src.is_file() else Path("/app/receiver.py")))
tone = struct.pack("<1920h", *(int(8000*math.sin(2*math.pi*f*i/48000))
               for i in range(960) for f in (500,1000)))


def play(output, frame, count):
    for _ in range(count):
        try:
            output.write(frame)
        except BrokenPipeError:
            break
    output.close()


def stream(conn, codec):
    rfd, wfd = os.pipe()
    producer = threading.Thread(target=play,args=(os.fdopen(wfd,"wb",buffering=0),tone,5000),daemon=True)
    producer.start()
    enc = r["Opus"]() if codec==b"opus" else None
    try:
        with os.fdopen(rfd,"rb",buffering=0) as pipe:
            r["pump"](conn,pipe,enc)
    except (BrokenPipeError, ConnectionResetError):
        pass
    finally:
        if enc:
            enc.close()
        conn.close()
        producer.join(1)
        assert not producer.is_alive()


def check(codec):
    left,right=socket.socketpair()
    right.settimeout(3)
    t=threading.Thread(target=stream,args=(left,codec),daemon=True)
    t.start()
    with right, right.makefile('rb') as f:
        start=time.monotonic()
        frames=[]
        for _ in range(51):
            size=struct.unpack("!H",f.read(2))[0]
            frames.append(f.read(size))
        elapsed=time.monotonic()-start
        assert .85 < elapsed < 1.65,elapsed
        if codec==b"s16l":
            assert all(p==tone for p in frames)
        else:
            lib=c.CDLL("libopus.so.0")
            lib.opus_decoder_create.restype=c.c_void_p
            decoder=c.c_void_p(lib.opus_decoder_create(48000,2,None))
            assert decoder
            out=(c.c_short*1920)()
            for packet in frames:
                assert lib.opus_decode(decoder,packet,len(packet),out,960,0)==960
            lib.opus_decoder_destroy(decoder)
            for channel,cycles in [(out[0::2],10),(out[1::2],20)]:
                actual=sum(a<0<=b for a,b in zip(channel,channel[1:]))
                assert abs(actual-cycles)<=1,actual
    t.join(1)
    assert not t.is_alive()
    print(codec.decode(), "51 frames, seconds",round(elapsed,3),"stereo OK, payload kbps",sum(map(len,frames))*8//1020)


if __name__=="__main__":
    if len(sys.argv)>1 and sys.argv[1]=="--fixture":
        with socket.socket(socket.AF_UNIX) as server:
            server.bind(sys.argv[2])
            server.listen(1)
            print("ready",flush=True)
            while True:
                conn,_ = server.accept()
                codec=conn.recv(4,socket.MSG_WAITALL)
                if codec:
                    stream(conn,codec)
    else:
        check(b"s16l")
        check(b"opus")
