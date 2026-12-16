// Build: bundle src/ into ONE self-contained dist/index.html (v1), plus the
// PWA files used only when hosted (v2): manifest, service worker, icons.
//
// Why inline everything: Chrome blocks <script type="module"> from file://
// URLs (CORS), so the local-file version must have no external scripts.
import * as esbuild from 'esbuild';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { drawIcon } from './scripts/png.mjs';

const SIZE_BUDGET = 100 * 1024; // §2.2: dist/index.html ≤ 100 KB, unminified
const root = new URL('./', import.meta.url);
const p = (rel) => new URL(rel, root);

const fail = (msg) => { console.error(`build failed: ${msg}`); process.exit(1); };

const { outputFiles, warnings } = await esbuild.build({
  entryPoints: [fileURLToPath(p('src/main.js'))],
  bundle: true,
  write: false,
  format: 'iife',
  target: ['es2020', 'chrome100', 'safari15', 'firefox100'],
  charset: 'utf8',        // keep − × ÷ as literal characters (the page is UTF-8)
  legalComments: 'none',
  logLevel: 'silent',
});
for (const w of warnings) console.warn(`esbuild warning: ${w.text}`);

const js = outputFiles[0].text;
const css = await readFile(p('src/style.css'), 'utf8');
const template = await readFile(p('src/index.html'), 'utf8');

// Inline-safety: esbuild already escapes "</script" in string literals, but check the result anyway.
if (/<\/script/i.test(js) || /<!--/.test(js)) fail('bundled JS contains "</script" or "<!--", which would break the inline <script>.');
if (/<\/style/i.test(css)) fail('CSS contains "</style".');
if (!template.includes('/*@JS@*/') || !template.includes('/*@CSS@*/')) fail('template placeholders missing.');

// Use function replacers so "$&"-style patterns in the code are never interpreted.
const html = template.replace('/*@CSS@*/', () => css).replace('/*@JS@*/', () => js);
const bytes = Buffer.byteLength(html, 'utf8');
if (bytes > SIZE_BUDGET) fail(`dist/index.html is ${bytes} bytes, over the ${SIZE_BUDGET}-byte budget.`);

await mkdir(p('dist/'), { recursive: true });
await writeFile(p('dist/index.html'), html);

// ── v2 / PWA files ──
const version = createHash('sha256').update(html).digest('hex').slice(0, 12);
const sw = (await readFile(p('scripts/sw.template.js'), 'utf8')).replace('__VERSION__', version);
const manifest = {
  name: 'Better Zetamac',
  short_name: 'Better Zetamac',
  description: 'Keyboard-only mental arithmetic trainer with per-config stats.',
  id: './',
  start_url: './',
  scope: './',
  display: 'standalone',
  background_color: '#faf9f5',
  theme_color: '#faf9f5',
  icons: [
    { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
};
await Promise.all([
  writeFile(p('dist/sw.js'), sw),
  writeFile(p('dist/manifest.webmanifest'), `${JSON.stringify(manifest, null, 2)}\n`),
  writeFile(p('dist/icon-192.png'), drawIcon(192)),
  writeFile(p('dist/icon-512.png'), drawIcon(512)),
  writeFile(p('dist/apple-touch-icon.png'), drawIcon(180)),
]);

console.log(`dist/index.html  ${(bytes / 1024).toFixed(1)} KB of ${SIZE_BUDGET / 1024} KB budget  (cache ${version})`);
