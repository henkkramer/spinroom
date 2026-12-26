// Short, original two-bar loops. Nothing is recorded, fetched or streamed.
const riffs = [
  [7, 12, 14, 0, 15, 14, 7, 0, 5, 10, 12, 0, 10, 7, 3, 5],
  [4, 7, 9, 7, 0, 4, 0, 2, 4, 7, 11, 12, 9, 7, 2, 4],
  [12, 15, 19, 17, 0, 17, 15, 10, 7, 10, 12, 14, 15, 0, 14, 10],
];
const beat = [0.26, 0.31, 0.22];
const sine = (hz, t) => Math.sin(2 * Math.PI * hz * t);

function render(context, index) {
  const step = beat[index];
  const rate = 22050;
  const buffer = context.createBuffer(1, Math.round(step * rate * 16), rate);
  const channel = buffer.getChannelData(0);
  for (let i = 0; i < channel.length; i++) {
    const time = i / rate,
      n = Math.floor(time / step),
      t = time - n * step;
    const note = riffs[index][n];
    const pitch = [220, 196, 164.81][index] * 2 ** (note / 12);
    const envelope = Math.min(1, t * 150, (step - t) * 80);
    const pluck = note
      ? (sine(pitch, t) + 0.22 * sine(pitch * 2, t)) * Math.exp(-t * 12)
      : 0;
    const bass =
      sine([110, 98, 82.4][index] * (n >= 8 ? 0.75 : 1), t) * Math.exp(-t * 7);
    const drum =
      n % 4 === 0
        ? sine(95 - 120 * t, t) * Math.exp(-26 * t)
        : sine(3700, t) * sine(4913, t) * Math.exp(-48 * t) * 0.27;
    channel[i] = envelope * (0.13 * pluck + 0.12 * bass + 0.17 * drum);
  }
  return buffer;
}

let context, source;
const loops = new Map();
export function unlock() {
  try {
    context ??= new AudioContext();
    void context.resume().catch(() => {});
    return true;
  } catch {
    return false;
  }
}
export function silence() {
  source?.stop();
  source?.disconnect();
  source = undefined;
}
export function listen(index, offset, seconds) {
  silence();
  if (!context || seconds <= 0) return;
  if (!loops.has(index)) loops.set(index, render(context, index));
  source = context.createBufferSource();
  source.buffer = loops.get(index);
  source.loop = true;
  source.connect(context.destination);
  source.start(0, offset % source.buffer.duration, seconds);
}
window.addEventListener("pagehide", silence);
