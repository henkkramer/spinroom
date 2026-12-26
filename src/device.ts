import { useEffect, useRef, useState } from "react";
import { api, enterDevice, message } from "./api";

type Stage = "home" | "connecting" | "listening" | "guest" | "ended";
type State = {
  stage: Stage;
  label?: string;
  id?: string;
  invite?: string;
  pcm?: boolean;
};
const link = location.hash.match(/^#join=([a-f0-9]{48})\.([a-f0-9]{48})$/);
const guest = location.hash.startsWith("#join=");
const saved = location.hash === "#listen";
// WebKit can report raw Opus support but reject the first packet. Provide
// OpusHead v1 (stereo, 48 kHz, no pre-skip) and probe a real silent packet.
const opus = {
  codec: "opus",
  sampleRate: 48000,
  numberOfChannels: 2,
  description: new Uint8Array([
    79, 112, 117, 115, 72, 101, 97, 100, 1, 2, 0, 0, 128, 187, 0, 0, 0, 0, 0,
  ]),
};
async function supportsOpus() {
  if (typeof AudioDecoder === "undefined") return false;
  let probe: AudioDecoder | undefined;
  try {
    let decoded = false;
    probe = new AudioDecoder({
      output: (audio) => {
        try {
          const sample = new Float32Array(audio.numberOfFrames);
          audio.copyTo(sample, { planeIndex: 1, format: "f32-planar" });
          decoded =
            audio.sampleRate === 48000 &&
            audio.numberOfChannels === 2 &&
            sample.length > 0;
        } catch {
          decoded = false;
        } finally {
          audio.close();
        }
      },
      error: () => {},
    });
    probe.configure(opus);
    probe.decode(
      new EncodedAudioChunk({
        type: "key",
        timestamp: 0,
        duration: 20000,
        data: new Uint8Array([252, 255, 254]),
      }),
    );
    await probe.flush();
    return decoded;
  } catch {
    return false;
  } finally {
    if (probe && probe.state !== "closed") probe.close();
  }
}
const interrupted =
  "Audio interrupted. Resume to start a new listening session.";
const initial: State = link
  ? { stage: "guest", id: link[1], invite: link[2] }
  : guest || saved
    ? {
        stage: "ended",
        label: guest ? "Invalid device invitation." : interrupted,
      }
    : { stage: "home" };
if (link) enterDevice(link[1]);

function backHome() {
  history.replaceState(null, "", guest ? "/?guest" : "/");
  location.reload();
}

class Listener {
  private context: AudioContext;
  private node?: AudioWorkletNode;
  private socket?: WebSocket;
  private decoder?: AudioDecoder;
  private timer?: number;
  private deadline?: number;
  private closed = false;
  private generation = -1;
  private sequence = 0;
  private lastCatchUp = -Infinity;
  private pcm = false;
  private setState: (s: State) => void;
  constructor(update: (s: State) => void) {
    this.setState = update;
    const nav = navigator as Navigator & { audioSession?: { type: string } };
    try {
      if (nav.audioSession) nav.audioSession.type = "playback";
    } catch {
      /* optional */
    }
    this.context = new AudioContext({ latencyHint: "interactive" });
  }
  async open(forcePCM: boolean) {
    // Called synchronously by the button so Safari grants audio playback.
    const ctx = this.context;
    this.deadline = window.setTimeout(
      () =>
        this.close(
          "Could not start device audio. Check your private connection.",
        ),
      18000,
    );
    await ctx.resume();
    if (this.closed) return;
    if (ctx.state !== "running" || !ctx.audioWorklet)
      throw Error("Audio is unavailable. Try a current Safari tab.");
    ctx.onstatechange = () => {
      if (ctx.state !== "running") this.close(interrupted);
    };
    await ctx.audioWorklet.addModule("/receiver.js");
    if (this.closed) return;
    this.node = new AudioWorkletNode(ctx, "spinroom-receiver", {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [2],
    });
    this.node.onprocessorerror = () =>
      this.close("Audio stopped. Resume to reconnect.");
    this.node.connect(ctx.destination);
    this.pcm = forcePCM || !(await supportsOpus());
    if (this.closed) return;
    if (
      this.pcm &&
      !forcePCM &&
      !window.confirm(
        "This browser needs uncompressed audio, about 690 MB per hour. Continue?",
      )
    ) {
      this.close("Device playback cancelled.");
      return;
    }
    const { ticket } = await api<{ ticket: string }>("listen");
    if (this.closed) return;
    const ws = (this.socket = new WebSocket(
      "wss://" + location.host + "/api/device",
    ));
    ws.binaryType = "arraybuffer";
    ws.onopen = () => {
      window.clearTimeout(this.deadline);
      ws.send(JSON.stringify({ ticket, codec: this.pcm ? "s16l" : "opus" }));
      this.timer = window.setInterval(() => {
        if (ws.readyState === WebSocket.OPEN && ctx.state === "running")
          ws.send("alive");
      }, 3000);
    };
    ws.onclose = () =>
      this.close("The receiver disconnected. Check Tailscale, then resume.");
    ws.onerror = () =>
      this.close(
        "The private audio connection failed. Check your private connection.",
      );
    ws.onmessage = (e) => {
      try {
        if (typeof e.data !== "string") {
          this.packet(e.data);
          return;
        }
        const msg = JSON.parse(e.data);
        if (msg.ended) return this.close(msg.ended);
        if (msg.setup)
          this.setState({
            stage: "connecting",
            label:
              "One-time setup in Roon → Settings → Audio. Enable the new Squeezelite output and name it “" +
              msg.setup +
              "”. Leave this screen open.",
          });
        if (msg.verifying)
          this.setState({
            stage: "connecting",
            label: "Verifying the dedicated output with Roon…",
          });
        if (msg.reset !== undefined) this.reset(msg.reset);
        if (msg.ready) {
          enterDevice(msg.ready);
          this.setState({
            stage: "listening",
            id: msg.ready,
            invite: msg.invite,
            pcm: this.pcm,
          });
        }
      } catch {
        this.close(
          "The browser could not decode audio. Try uncompressed audio.",
        );
      }
    };
  }
  reset(generation: number) {
    this.generation = generation;
    this.sequence = 0;
    this.node?.port.postMessage(null);
    if (this.decoder && this.decoder.state !== "closed") this.decoder.close();
    if (this.pcm) return;
    this.decoder = new AudioDecoder({
      output: (audio) => {
        try {
          if (generation !== this.generation || this.closed) return;
          const channels = [0, 1].map((planeIndex) => {
            const values = new Float32Array(audio.numberOfFrames);
            audio.copyTo(values, { planeIndex, format: "f32-planar" });
            return values;
          });
          this.frames(channels);
        } catch {
          this.close("Audio format unavailable. Try uncompressed audio.");
        } finally {
          audio.close();
        }
      },
      error: () => this.close("Decoder unavailable. Try uncompressed audio."),
    });
    this.decoder.configure(opus);
  }
  frames(channels: Float32Array[]) {
    this.node?.port.postMessage(
      channels,
      channels.map((c) => c.buffer as ArrayBuffer),
    );
  }
  packet(raw: ArrayBuffer) {
    const packet = new DataView(raw);
    if (packet.getUint8(0) !== this.generation) return;
    const seq = packet.getUint32(1);
    if (seq !== this.sequence++) throw Error("Audio out of order");
    if (this.pcm) {
      if (raw.byteLength !== 3845) throw Error("Invalid frame");
      const l = new Float32Array(960),
        r = new Float32Array(960);
      for (let i = 0; i < 960; i++) {
        l[i] = packet.getInt16(5 + i * 4, true) / 32768;
        r[i] = packet.getInt16(7 + i * 4, true) / 32768;
      }
      this.frames([l, r]);
    } else if (this.decoder) {
      if (this.decoder.decodeQueueSize > 12) {
        // A camera or layout change can deliver a burst of 20 ms frames.
        // Drop one stale queue and resume at the live edge. Keep the stream
        // sequence and all server-side stop conditions intact.
        const now = performance.now();
        if (now - this.lastCatchUp < 3000)
          return this.close("Audio keeps falling behind. Resume to reconnect.");
        this.lastCatchUp = now;
        this.decoder.reset();
        this.decoder.configure(opus);
        this.node?.port.postMessage(null);
      }
      this.decoder.decode(
        new EncodedAudioChunk({
          type: "key",
          timestamp: seq * 20000,
          duration: 20000,
          data: new Uint8Array(raw, 5),
        }),
      );
    }
  }
  tone() {
    if (this.closed) return;
    const ctx = this.context,
      osc = ctx.createOscillator(),
      gain = ctx.createGain(),
      now = ctx.currentTime;
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(0.055, now + 0.03);
    gain.gain.linearRampToValueAtTime(0, now + 0.35);
    osc.frequency.value = 523.25;
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.36);
  }
  close(reason: string) {
    if (this.closed) return;
    this.closed = true;
    window.clearTimeout(this.deadline);
    window.clearInterval(this.timer);
    this.socket?.close();
    if (this.decoder && this.decoder.state !== "closed") this.decoder.close();
    this.node?.disconnect();
    this.context.onstatechange = null;
    void this.context.close().catch(() => {});
    this.setState({ stage: "ended", label: reason });
  }
}

export function useDevice() {
  const [state, setState] = useState<State>(initial);
  const current = useRef<Listener | undefined>(undefined);
  useEffect(() => {
    const exit = () => current.current?.close(interrupted);
    window.addEventListener("pagehide", exit);
    return () => {
      window.removeEventListener("pagehide", exit);
      exit();
    };
  }, []);
  const start = (pcm = false) => {
    current.current?.close("Reconnecting…");
    history.replaceState(null, "", "/#listen");
    setState({
      stage: "connecting",
      label: "Connecting to the private Roon output…",
    });
    try {
      const session = (current.current = new Listener(setState));
      void session.open(pcm).catch((e) => session.close(message(e)));
    } catch (e) {
      setState({ stage: "ended", label: message(e) });
    }
  };
  const ended = (label = "This device session ended.") => {
    current.current?.close(label);
    if (!current.current) setState({ stage: "ended", label });
  };
  return {
    ...state,
    guest,
    start,
    ended,
    backHome,
    tone: () => current.current?.tone(),
  };
}
export type ListeningDevice = ReturnType<typeof useDevice>;
