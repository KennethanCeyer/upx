import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const upLogoPath = path.resolve(rootDir, "..", "up", "docs", "logo.svg");

const CANONICAL_UP_EMBLEM_PATH =
  "M80.00 110.20 C75.77 108.92 72.14 105.84 69.50 102.33 C69.22 96.58 74.02 91.11 73.79 85.28 C73.58 79.96 70.34 75.10 69.89 69.71 C68.95 72.60 69.64 76.32 70.03 79.40 C50.80 77.66 32.51 68.21 19.53 53.98 C6.89 40.11 -0.33 20.56 2.75 1.82 C7.57 12.27 15.21 21.27 24.47 28.16 C31.84 33.65 41.47 35.33 48.14 41.60 C54.73 47.78 61.34 56.27 71.12 56.25 C75.00 51.69 75.21 43.36 83.89 41.99 C86.36 41.60 90.04 40.38 90.20 44.08 C88.11 43.00 86.67 45.97 85.96 47.56 C84.59 50.59 87.68 56.95 88.88 56.25 C98.66 56.27 105.27 47.78 111.86 41.60 C118.53 35.33 128.16 33.65 135.53 28.16 C144.79 21.27 152.43 12.27 157.25 1.82 C160.33 20.56 153.11 40.11 140.47 53.98 C127.49 68.21 109.20 77.66 89.97 79.40 C90.36 76.32 91.05 72.60 90.11 69.71 C89.66 75.10 86.42 79.96 86.21 85.28 C85.98 91.11 90.78 96.58 90.50 102.33 C87.86 105.84 84.23 108.92 80.00 110.20 Z";

function extractPathD(content) {
  const m = content.match(/\bd="([^"]+)"/);
  return m ? m[1] : null;
}

let canonical = CANONICAL_UP_EMBLEM_PATH;
if (fs.existsSync(upLogoPath)) {
  const extracted = extractPathD(fs.readFileSync(upLogoPath, "utf8"));
  if (!extracted || extracted !== CANONICAL_UP_EMBLEM_PATH) {
    console.error(`[brand-verify] canonical up logo path drift detected in ${upLogoPath}`);
    process.exit(1);
  }
  canonical = extracted;
}

const targets = [
  "docs/logo.svg",
  "docs/logo_dark.svg",
  "docs/logo_light.svg",
  "docs/assets/logo.svg",
  "docs/assets/logo_dark.svg",
  "docs/assets/logo_light.svg",
  "website/public/favicon.svg",
  "website/src/components/Header.upx",
];

let failed = 0;
for (const rel of targets) {
  const full = path.join(rootDir, rel);
  if (!fs.existsSync(full)) {
    console.error(`[brand-verify] FAIL missing ${rel}`);
    failed += 1;
    continue;
  }
  const actual = extractPathD(fs.readFileSync(full, "utf8"));
  if (actual !== canonical) {
    console.error(`[brand-verify] FAIL path mismatch in ${rel}`);
    failed += 1;
  } else {
    console.log(`[brand-verify] OK ${rel}`);
  }
}

if (failed > 0) {
  process.exit(1);
}
console.log(`[brand-verify] PASS all ${targets.length} brand surfaces match repos/up/docs/logo.svg 100%`);
