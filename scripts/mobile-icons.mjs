// Run with node scripts/mobile-icons.mjs from the repository root.
import sharp from 'sharp';
import { writeFile } from 'node:fs/promises';

const mint = '#6FE3B4';
const android = 'apps/mobile/android/app/src/main/res';
const leaf = `<path fill="#000" d="M253 117 Q257 114 262 117 Q289 136 305 159 L308 157
  C330 181 349 207 348.5 234 L356 226 Q370 266 353.5 299.5 L361 297
  C350 336 311 369 268 374 Q262 351 262 320 L262 166 A5.5 5.5 0 0 0 251 166
  L251 312 Q251 365 270 410 Q273 418 266 420 Q259 422 256 414 Q249 394 246 374
  C202 370 163 338 151 297 L158.5 299 C147 278 147 250 156 226 L163.5 234
  C163 208 183 181 205 157 L208 159 Q226 135 253 117 Z"/>`;
const bars = [30, 63, 89, 105, 153, 153, 105, 89, 63, 30].map((height, i) => {
  const x = 256 + (i < 5 ? i - 5 : i - 4) * 17.7;
  return `<rect x="${x - 5.3}" y="${273.5 - height / 2}" width="10.6" height="${height}" rx="5.3" fill="black"/>`;
}).join('');

async function icon(file, size, fraction, shape = 'square') {
  const radius = shape === 'round' ? 256 : shape === 'rounded' ? 112 : 0;
  const background = shape === 'foreground' ? '' : `<rect width="512" height="512" rx="${radius}" fill="${mint}"/>`;
  const source = `<svg xmlns="http://www.w3.org/2000/svg" width="2048" height="2048" viewBox="0 0 512 512">
    ${background}
    <g transform="translate(256 256) scale(${512 * fraction / 304}) translate(-256 -261)">
      <mask id="wave"><rect width="512" height="512" fill="white"/>${bars}</mask>
      <g mask="url(#wave)">${leaf}</g>
    </g></svg>`;
  const image = sharp(Buffer.from(source)).resize(size);
  if (shape === 'square') image.removeAlpha();
  await image.png({ compressionLevel: 9 }).toFile(file);
}

await icon('apps/web/app/apple-icon.png', 180, .78);
await icon('apps/web/app/icon.png', 512, .78);
await icon('apps/web/public/icons/icon-192.png', 192, .78);
await icon('apps/web/public/icons/icon-512.png', 512, .78);
await icon('apps/web/public/icons/icon-maskable-512.png', 512, .74);
await icon('apps/mobile/ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png', 1024, .78);
await writeFile(`${android}/values/ic_launcher_background.xml`, `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="ic_launcher_background">${mint}</color>
</resources>
`);
for (const [density, scale] of Object.entries({ mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 })) {
  const prefix = `${android}/mipmap-${density}/ic_launcher`;
  await icon(prefix + '.png', 48 * scale, .78, 'rounded');
  await icon(prefix + '_round.png', 48 * scale, .76, 'round');
  // The visible adaptive icon is cropped out of a larger 108 dp foreground.
  await icon(prefix + '_foreground.png', 108 * scale, .53, 'foreground');
}
