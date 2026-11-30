/**
 * Builds a shareable single-file preview of the app.
 *
 *   node scripts/build-preview.mjs [outFile]
 *
 * Runs the single-file Vite build and rewrites it as a bare HTML fragment (title, styles,
 * root element, script; no <html>/<head>/<body>), which is the shape hosted preview pages expect.
 * The app shell is sized with 100% instead of 100dvh so it fits inside a host frame that adds
 * its own safe-area padding.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outFile = resolve(process.argv[2] ?? resolve(root, 'dist-single', 'preview.html'));

execFileSync('npx', ['vite', 'build', '--mode', 'single'], { cwd: root, stdio: 'inherit' });
const html = readFileSync(resolve(root, 'dist-single', 'index.html'), 'utf8');

/** Returns the inner text of every <tag ...>...</tag> block, matching each opening tag with the next closing tag. */
function blocks(source, tag) {
  const found = [];
  const open = new RegExp(`<${tag}\\b[^>]*>`, 'g');
  const close = `</${tag}>`;
  let match;
  while ((match = open.exec(source))) {
    const start = match.index + match[0].length;
    const end = source.indexOf(close, start);
    if (end === -1) break;
    found.push(source.slice(start, end));
    open.lastIndex = end + close.length;
  }
  return found;
}

const styles = blocks(html, 'style');
const scripts = blocks(html, 'script');
if (styles.length === 0 || scripts.length === 0) {
  throw new Error('Unexpected single-file build output: no inline <style> or <script> found.');
}

const fragment = [
  '<title>RedLab</title>',
  ...styles.map((css) => `<style>${css}</style>`),
  // Fit the host frame instead of the dynamic viewport.
  '<style>html,body,#root{height:100%}[data-breakpoint]{height:100%!important}</style>',
  '<div id="root"></div>',
  ...scripts.map((js) => `<script type="module">${js}</script>`),
  '',
].join('\n');

mkdirSync(dirname(outFile), { recursive: true });
writeFileSync(outFile, fragment);
console.log(`Preview written to ${outFile} (${(fragment.length / 1024).toFixed(0)} kB)`);
