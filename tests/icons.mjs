import assert from "node:assert/strict";

export async function checkHomeIcons(page, { manifest = false } = {}) {
  const icons = await page.evaluate(async (manifest) => {
    const links = Array.from(
      document.querySelectorAll('link[rel="apple-touch-icon"]'),
      (link) => ({ src: link.href, sizes: link.sizes.value }),
    );
    if (manifest) {
      const url = document.querySelector('link[rel="manifest"]').href;
      const data = await (await fetch(url)).json();
      links.push(...data.icons);
    }
    return Promise.all(
      links.map(async ({ src, sizes }) => {
        const image = new Image();
        image.src = src;
        await image.decode();
        return [sizes, image.naturalWidth, image.naturalHeight];
      }),
    );
  }, manifest);
  assert.deepEqual(
    icons,
    (manifest ? [120, 180, 192, 512] : [120, 180]).map((n) => [
      `${n}x${n}`,
      n,
      n,
    ]),
  );
}
