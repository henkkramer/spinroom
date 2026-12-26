import { CardLibrary } from "../server/cards.mjs";
import { performance } from "node:perf_hooks";
const cards = new CardLibrary({ store: { read: () => ({}), save: () => {} } });
if (!process.argv[2]) throw Error("Supply one or more scanned URLs.");
for (const input of process.argv.slice(2)) {
  const start = performance.now();
  try {
    const code = cards.parse(input);
    const result = await cards.resolve(code);
    const end = performance.now();
    const warm = await cards.resolve(code);
    console.log(
      code.key,
      result === warm ? "matched" : "cache miss",
      Math.round(end - start) + "ms first",
      (performance.now() - end).toFixed(2) + "ms cached",
    );
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
