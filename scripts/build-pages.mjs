import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const output = path.join(root, 'dist');
const publicFiles = [
  '_headers',
  'admin.css',
  'admin.html',
  'admin.js',
  'booking.html',
  'dashboard.html',
  'data.js',
  'events.html',
  'icons.js',
  'index.html',
  'manifest.json',
  'notifications.js',
  'payment.css',
  'robots.txt',
  'shared-ui.css',
  'shared-ui.js',
  'sitemap.xml',
  'style.css'
];

if (fs.existsSync(output)) fs.rmSync(output, { recursive: true, force: true });
fs.mkdirSync(output, { recursive: true });

for (const file of publicFiles) {
  const source = path.join(root, file);
  if (!fs.existsSync(source)) throw new Error(`Required Pages asset is missing: ${file}`);
  fs.copyFileSync(source, path.join(output, file));
}

const imageOutput = path.join(output, 'images');
fs.mkdirSync(imageOutput, { recursive: true });
for (const file of fs.readdirSync(path.join(root, 'images'))) {
  if (!/\.(?:svg|png|jpe?g|webp|avif|gif)$/i.test(file)) continue;
  fs.copyFileSync(path.join(root, 'images', file), path.join(imageOutput, file));
}

if (!fs.existsSync(path.join(imageOutput, 'favicon.svg'))) {
  throw new Error('Required Pages asset is missing: images/favicon.svg');
}

console.log(`Prepared ${publicFiles.length} public files and image assets in dist/.`);
