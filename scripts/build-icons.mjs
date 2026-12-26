// Run with Node and Playwright Chromium when the artwork changes. The app
// ships the PNGs so ordinary builds and the server never need a browser.
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const sizes = [
  [120, "apple-touch-icon-120.png"],
  [180, "apple-touch-icon.png"],
  [192, "icon-192.png"],
  [512, "icon-512.png"],
];

const browser = await chromium.launch({
  executablePath: process.env.BROWSER_PATH,
});
try {
  const page = await browser.newPage();
  for (const [size, name] of sizes) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<style>
      * { margin: 0 }
      body {
        background: linear-gradient(150deg, #ff7841, #ff582e 58%, #fb4422);
        display: grid;
        place-items: center;
        height: 100vh;
      }
      .vinyl {
        width: ${2 * Math.round(size * 0.395)}px;
        aspect-ratio: 1;
        border-radius: 50%;
        background: conic-gradient(from -50deg, #141311, #484545 7%, #1b1a19 14%,
          #101010 32%, #171614 46%, #413e3d 57%, #171615 64%, #101010 84%, #141311);
        box-shadow: inset 0 0 0 1.4vw #141311, 0 1.6vw 2.4vw #9b220e55;
      }
      svg { display: block; width: 100% }
    </style>
    <div class="vinyl">
      <svg viewBox="-200 -200 400 400">
        <g fill="none" stroke="#fff" stroke-opacity=".14" stroke-width="2.5">
          <circle r="178" /><circle r="156" /><circle r="134" /><circle r="112" />
        </g>
        <circle r="85" fill="#ff612f" />
        <path transform="rotate(-23)" d="M-85 0a85 85 0 0 0 170 0Z" fill="#ff4b23" />
        <circle r="18" fill="#161513" />
      </svg>
    </div>`);
    await page.screenshot({
      path: fileURLToPath(new URL("../public/" + name, import.meta.url)),
    });
  }
} finally {
  await browser.close();
}
