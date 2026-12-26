import { build } from "vite";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = new URL("../walkthrough/", import.meta.url);
await build({
  root: fileURLToPath(root),
  base: "./",
  publicDir: false,
  build: {
    // The full app imports invitation dialogs, which this static tour never renders.
    rollupOptions: {
      treeshake: { moduleSideEffects: (id) => !id.includes("/qrcode.react/") },
    },
    modulePreload: { polyfill: false },
    assetsInlineLimit: 0,
  },
});

const licenses = [
  "Spinroom",
  "react",
  "react-dom",
  "scheduler",
  "lucide-react",
  "@fontsource-variable/dm-sans",
  "@fontsource/bricolage-grotesque",
];
const text = await Promise.all(
  licenses.map(async (name) => {
    const path =
      name === "Spinroom"
        ? "../LICENSE"
        : "../node_modules/" + name + "/LICENSE";
    return name + "\n\n" + (await readFile(new URL(path, root), "utf8"));
  }),
);
await writeFile(new URL("dist/licenses.txt", root), text.join("\n\n"));
await writeFile(new URL("dist/.nojekyll", root), "");
