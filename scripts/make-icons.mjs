import sharp from "sharp";
import { readFileSync } from "node:fs";

const svg = readFileSync("public/favicon.svg");

const targets = [
  { out: "public/favicon-32.png", size: 32 }, // browser tab fallback
  { out: "public/apple-touch-icon.png", size: 180 }, // iOS home screen
  { out: "public/icon-192.png", size: 192 }, // PWA
  { out: "public/icon-512.png", size: 512 }, // PWA / store
];

for (const { out, size } of targets) {
  await sharp(svg, { density: 384 })
    .resize(size, size)
    .png({ compressionLevel: 9 })
    .toFile(out);
  console.log("wrote", out, `${size}x${size}`);
}
