import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export class Problem extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
export function check(value, message, status) {
  if (!value) throw new Problem(message, status);
}
export function plain(value, max = 160) {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\x00-\x1f\x7F\u202A-\u202E\u2066-\u2069]/g, " ")
    .trim()
    .replace(/\s+/g, " ")
    .slice(0, max);
}
export function disk(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return {
    read(name, fallback) {
      try {
        return JSON.parse(readFileSync(join(dir, name + ".json"), "utf8"));
      } catch (err) {
        if (err.code === "ENOENT") return fallback;
        throw err;
      }
    },
    save(name, data) {
      const file = join(dir, name + ".json");
      writeFileSync(file + ".tmp", JSON.stringify(data, null, 2) + "\n", {
        mode: 0o600,
      });
      renameSync(file + ".tmp", file);
    },
  };
}
