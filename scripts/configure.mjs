import { writeFile, access } from "node:fs/promises";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { stdin, stdout } from "node:process";

const defaults = {
  host: "127.0.0.1",
  "roon-port": "9330",
  port: "3220",
  origin: "",
  cpus: "0-1",
};
const prompts = {
  host: "Roon Server IP address or DNS name",
  "roon-port": "Roon extension port",
  port: "Spinroom HTTP port on loopback",
  origin: "Private HTTPS address for guests (leave blank for localhost)",
  cpus: "Allowed logical CPUs",
};
const isPort = (v) => /^\d{1,5}$/.test(v) && +v > 0 && +v <= 65535;
function validate(input) {
  if (
    !/^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(
      input.host,
    )
  )
    throw Error("Enter a hostname or IPv4 address without a port or scheme.");
  if (!isPort(input.port) || !isPort(input["roon-port"]))
    throw Error("Ports must be between 1 and 65535.");
  if (
    !/^\d+(-\d+)?(,\d+(-\d+)?)*$/.test(input.cpus) ||
    input.cpus.split(",").some((s) => {
      const [a, b] = s.split("-");
      return b && +b < +a;
    })
  )
    throw Error("Enter a CPU list such as 0 or 0-1.");
  if (input.origin) {
    const url = new URL(input.origin);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.pathname !== "/" ||
      url.search ||
      url.hash ||
      !/^https:\/\/[a-z\d.\-:\[\]]+\/?$/i.test(input.origin)
    )
      throw Error("Use an HTTPS origin without a path, credentials or query.");
    input.origin = url.origin;
  }
}
async function configure() {
  const { values } = parseArgs({
    options: {
      ...Object.fromEntries(
        Object.keys(defaults).map((key) => [key, { type: "string" }]),
      ),
      defaults: { type: "boolean" },
      offline: { type: "boolean" },
    },
  });
  const exists = await access(".env").then(
    () => true,
    () => false,
  );
  if (exists)
    throw Error(
      "Keeping your existing .env file. Edit it directly to change settings.",
    );
  const input = { ...defaults };
  if (!values.defaults && stdin.isTTY) {
    const terminal = createInterface({ input: stdin, output: stdout });
    try {
      for (const [key, label] of Object.entries(prompts)) {
        if (values[key] !== undefined) continue;
        const answer = await terminal.question(
          label + (input[key] ? " [" + input[key] + "]" : "") + " › ",
        );
        if (answer.trim()) input[key] = answer.trim();
      }
    } finally {
      terminal.close();
    }
  }
  for (const key of Object.keys(defaults))
    if (values[key] !== undefined) input[key] = values[key];
  validate(input);
  const fields = {
    ROON_HOST: input.host,
    ROON_PORT: input["roon-port"],
    BIND: "127.0.0.1",
    PORT: input.port,
    PUBLIC_ORIGIN: input.origin,
    CPUSET: input.cpus,
    ONLINE_LOOKUP: !values.offline,
  };
  await writeFile(
    ".env",
    Object.entries(fields)
      .map(([k, v]) => k + "=" + v + "\n")
      .join(""),
    { mode: 0o600, flag: "wx" },
  );
  console.log("Created .env. Review it, then run docker compose up -d --build");
  console.log(
    "Open " +
      (input.origin || "http://127.0.0.1:" + input.port) +
      " after pairing. See README.md for HTTPS and PIN setup.",
  );
}
configure().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
