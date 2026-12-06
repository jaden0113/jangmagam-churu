// Generates the PWA icons into public/icons. Run: node scripts/make-icons.mjs
import sharp from "sharp";
import { mkdir, writeFile } from "node:fs/promises";

const BG = "#0e1114";
const GOLD = "#e3c27a";
const UP = "#ff5d5d";

// Artwork lives in a 100x100 box, inside a centered safe zone so maskable crops never cut it.
function art(scale) {
  const s = scale;
  const t = (100 - 100 * s) / 2;
  return `<g transform="translate(${t} ${t}) scale(${s})">
    <rect x="22" y="58" width="12" height="20" rx="3" fill="${GOLD}" opacity="0.55"/>
    <rect x="44" y="46" width="12" height="32" rx="3" fill="${GOLD}" opacity="0.8"/>
    <rect x="66" y="26" width="12" height="52" rx="3" fill="${UP}"/>
    <polyline points="20,52 40,40 58,42 80,18" fill="none" stroke="${GOLD}" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="80" cy="18" r="4.2" fill="${GOLD}"/>
  </g>`;
}

function svg({ maskable, rounded }) {
  const radius = maskable ? 0 : rounded ? 22 : 0;
  const scale = maskable ? 0.6 : 0.78;
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="512" height="512">
    <rect width="100" height="100" rx="${radius}" fill="${BG}"/>
    ${art(scale)}
  </svg>`);
}

const out = "public/icons";
await mkdir(out, { recursive: true });
const jobs = [
  ["icon-192.png", 192, { maskable: false, rounded: true }],
  ["icon-512.png", 512, { maskable: false, rounded: true }],
  ["maskable-192.png", 192, { maskable: true }],
  ["maskable-512.png", 512, { maskable: true }],
  ["apple-touch-icon.png", 180, { maskable: true }],
];
for (const [name, size, opts] of jobs) {
  await sharp(svg(opts), { density: 384 }).resize(size, size).png().toFile(`${out}/${name}`);
}
await writeFile("src/app/icon.svg", svg({ maskable: false, rounded: true }).toString().replace('width="512" height="512"', ""));
console.log("icons written");
