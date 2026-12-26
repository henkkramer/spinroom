import { plain } from "./util.mjs";

// A SKU identifies a publisher pack even when a printing uses a different locale.
// The region is only a namespace for local keys. Never visit a scanned URL.
const markets = {
  Argentina: "ar",
  Australia: "au",
  Baltics: "ba",
  Belgium: "be",
  Brazil: "br",
  Canada: "ca",
  Chile: "cl",
  Croatia: "hr",
  "Czechia/Slovakia": "cz",
  France: "fr",
  Germany: "de",
  Global: "ww",
  Greece: "gr",
  "Hong Kong": "hk",
  Hungary: "hu",
  Iceland: "is",
  Israel: "il",
  Italy: "it",
  Japan: "jp",
  Korea: "kr",
  Lebanon: "lb",
  Mexico: "mx",
  Netherlands: "nl",
  "New Zealand": "nz",
  Nordics: "no",
  Peru: "pe",
  Philippines: "ph",
  Poland: "pl",
  Portugal: "pt",
  Romania: "ro",
  Spain: "es",
  Sweden: "se",
  Switzerland: "ch",
  Taiwan: "tw",
  "United Kingdom": "uk",
  "United States of America": "us",
};
export function packDirectory(sets) {
  const packs = new Map();
  for (const entry of sets) {
    const sku = plain(entry?.sku).toLowerCase(),
      data = entry?.gameset_data;
    if (
      !/^[a-z]{4}\d{4}$/.test(sku) ||
      !Array.isArray(data?.cards) ||
      packs.has(sku)
    )
      continue;
    const market =
      plain(data.gameset_language, 65).replace(
        /^Philipinnes$/,
        "Philippines",
      ) || "Other";
    const name =
      plain(data.gameset_name, 100)
        .replace(/^Hitster\s*[-–]?\s*/i, "")
        .replace(/^Original\s*[-–]\s*/i, "") || sku.toUpperCase();
    const ids = [
      ...new Set(
        data.cards
          .map((row) => Number(row?.CardNumber))
          .filter((x) => Number.isInteger(x) && x > 0 && x < 100000),
      ),
    ].sort((a, b) => a - b);
    if (!ids.length) continue;
    const region = Object.hasOwn(markets, market) ? markets[market] : "ww";
    packs.set(sku, {
      id: sku.toUpperCase(),
      sku,
      market,
      name,
      region,
      start: ids[0],
      count: ids.length,
      ...(ids.at(-1) - ids[0] + 1 !== ids.length ? { numbers: ids } : {}),
    });
  }
  return [...packs.values()].sort(
    (a, b) =>
      a.market.localeCompare(b.market) ||
      a.name.localeCompare(b.name) ||
      a.id.localeCompare(b.id),
  );
}
