// Stereo 48 kHz frames. The render thread owns its small bounded ring, so
// scans, camera teardown and React rendering cannot hold the playback clock.
class Receiver extends AudioWorkletProcessor {
  constructor() {
    super();
    this.size = 14400;
    this.left = new Float32Array(this.size);
    this.right = new Float32Array(this.size);
    this.clear();
    this.port.onmessage = ({ data }) => {
      if (!data) return this.clear();
      const [l, r] = data;
      if (this.write - this.read + l.length >= this.size) this.clear();
      for (let i = 0; i < l.length; i++) {
        const at = this.write++ % this.size;
        this.left[at] = l[i];
        this.right[at] = r[i];
      }
    };
  }
  clear() {
    this.read = 0;
    this.write = 0;
    this.primed = false;
  }
  process(_, outputs) {
    const [l, r] = outputs[0];
    const available = this.write - this.read;
    if (!this.primed && available < 4800) return true;
    this.primed = true;
    const step =
      (48000 / sampleRate) *
      (available > 8000 ? 1.003 : available < 2000 ? 0.998 : 1);
    for (let i = 0; i < l.length; i++) {
      if (this.read + 1 >= this.write) {
        this.clear();
        break;
      }
      const pos = Math.floor(this.read),
        frac = this.read - pos,
        a = pos % this.size,
        b = (pos + 1) % this.size;
      l[i] = this.left[a] + frac * (this.left[b] - this.left[a]);
      r[i] = this.right[a] + frac * (this.right[b] - this.right[a]);
      this.read += step;
    }
    return true;
  }
}
registerProcessor("spinroom-receiver", Receiver);
