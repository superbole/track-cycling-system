/**
 * Generate PNG app icons from public/icons/icon.svg.
 * Run: node scripts/generate-icons.mjs (from packages/web).
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const iconsDir = path.join(__dirname, "../public/icons");
const svgPath = path.join(iconsDir, "icon.svg");
const svg = readFileSync(svgPath);
// The icon background is the brand colour; theme.css is the one place it is defined (#409).
const themeCss = readFileSync(path.join(__dirname, "../src/theme.css"), "utf8");
const THEME_BG = /--brand:\s*(#[0-9a-fA-F]{6});/.exec(themeCss)?.[1];
if (!THEME_BG) {
  throw new Error("--brand not found in src/theme.css");
}

async function pngOnBackground(size, contentScale) {
  const inner = Math.round(size * contentScale);
  const offset = Math.round((size - inner) / 2);
  const artwork = await sharp(svg).resize(inner, inner).png().toBuffer();
  await sharp({
    create: {
      width: size,
      height: size,
      channels: 4,
      background: THEME_BG,
    },
  })
    .composite([{ input: artwork, left: offset, top: offset }])
    .png()
    .toFile(
      path.join(iconsDir, contentScale < 1 ? `icon-maskable-${size}.png` : `icon-${size}.png`),
    );
}

await pngOnBackground(192, 1);
await pngOnBackground(512, 1);
await pngOnBackground(512, 0.8);

console.log("Wrote icon-192.png, icon-512.png, icon-maskable-512.png");
