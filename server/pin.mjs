import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const derive = promisify(scrypt);
const hash = (pin, salt) =>
  derive(pin, Buffer.from(salt, "hex"), 32, { N: 16384, r: 8, p: 5 });

export const validPin = (pin) =>
  typeof pin === "string" && /^[0-9]{4,8}$/.test(pin);

// Existing installs use a JSON string, including custom codes of 8+ characters.
// Keep that bootstrap code readable until the host sets a PIN.
export function validCredential(saved) {
  return typeof saved === "string"
    ? saved.length >= 8
    : saved?.format === "scrypt-v1" &&
        typeof saved.salt === "string" &&
        /^[a-f0-9]{32}$/.test(saved.salt) &&
        typeof saved.digest === "string" &&
        /^[a-f0-9]{64}$/.test(saved.digest);
}

export async function makeCredential(pin) {
  const salt = randomBytes(16).toString("hex");
  const digest = await hash(pin, salt);
  return { format: "scrypt-v1", salt, digest: digest.toString("hex") };
}

export async function verifyPin(saved, attempt) {
  if (typeof attempt !== "string") return false;
  if (typeof saved === "string") {
    const a = Buffer.from(attempt),
      b = Buffer.from(saved);
    return a.length === b.length && timingSafeEqual(a, b);
  }
  if (!validPin(attempt)) return false;
  const digest = await hash(attempt, saved.salt);
  return timingSafeEqual(digest, Buffer.from(saved.digest, "hex"));
}
