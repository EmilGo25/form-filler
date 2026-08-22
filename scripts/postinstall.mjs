// Copies the pdf.js worker into public/ and fetches a Unicode font (Latin + Hebrew)
// used when exporting filled PDFs. Both are gitignored build artifacts.
import { createRequire } from 'node:module';
import { mkdir, copyFile, writeFile, access } from 'node:fs/promises';
import path from 'node:path';

const require = createRequire(import.meta.url);
const root = path.resolve(import.meta.dirname, '..');

const FONT_URL =
  'https://github.com/google/fonts/raw/main/ofl/notosanshebrew/NotoSansHebrew%5Bwdth%2Cwght%5D.ttf';
const FONT_DEST = path.join(root, 'public/fonts/NotoSansHebrew.ttf');

async function copyWorker() {
  const worker = require.resolve('pdfjs-dist/build/pdf.worker.min.mjs');
  await mkdir(path.join(root, 'public'), { recursive: true });
  await copyFile(worker, path.join(root, 'public/pdf.worker.min.mjs'));
  console.log('[postinstall] pdf.js worker -> public/pdf.worker.min.mjs');
}

async function fetchFont() {
  await mkdir(path.dirname(FONT_DEST), { recursive: true });
  try {
    await access(FONT_DEST);
    console.log('[postinstall] font already present');
    return;
  } catch {}
  const res = await fetch(FONT_URL);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  await writeFile(FONT_DEST, Buffer.from(await res.arrayBuffer()));
  console.log('[postinstall] font -> public/fonts/NotoSansHebrew.ttf');
}

await copyWorker();
try {
  await fetchFont();
} catch (err) {
  // Non-fatal: export falls back to a built-in Latin-only font.
  console.warn(`[postinstall] could not fetch font (${err.message}); export will be Latin-only`);
}
