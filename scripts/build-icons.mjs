/**
 * Generate assets/icon.png from assets/logo.svg (requires sharp).
 * Run: npm run icons
 */
import { existsSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const svg = join(root, 'assets', 'logo.svg');
const png = join(root, 'assets', 'icon.png');

async function main() {
  let sharp;
  try {
    sharp = (await import('sharp')).default;
  } catch {
    console.error('Install sharp first: npm install --save-dev sharp');
    process.exit(1);
  }
  if (!existsSync(svg)) {
    console.error('Missing', svg);
    process.exit(1);
  }
  await sharp(svg).resize(256, 256).png().toFile(png);
  console.log('Wrote', png);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
