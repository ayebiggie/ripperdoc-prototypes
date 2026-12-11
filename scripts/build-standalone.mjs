import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const outFile = path.join(projectRoot, 'ripperdoc-prototypes.html');

const result = await build({
  configFile: false,
  root: projectRoot,
  build: {
    write: false,
    cssCodeSplit: false,
    rollupOptions: {
      output: {
        format: 'iife',
        inlineDynamicImports: true
      }
    }
  }
});

const outputs = Array.isArray(result) ? result[0].output : result.output;
const htmlAsset = outputs.find((item) => item.type === 'asset' && item.fileName.endsWith('.html'));
const cssAsset = outputs.find((item) => item.type === 'asset' && item.fileName.endsWith('.css'));
const jsChunk = outputs.find((item) => item.type === 'chunk' && item.isEntry);

if (!htmlAsset || !jsChunk) {
  throw new Error('Missing expected HTML or JS entry in Vite build output.');
}

let html = typeof htmlAsset.source === 'string'
  ? htmlAsset.source
  : Buffer.from(htmlAsset.source).toString('utf8');

if (cssAsset) {
  const cssText = typeof cssAsset.source === 'string'
    ? cssAsset.source
    : Buffer.from(cssAsset.source).toString('utf8');
  const safeCss = cssText.replace(/<\/style>/gi, '<\\/style>');
  html = html.replace(
    /<link\b[^>]*rel=["']stylesheet["'][^>]*>/i,
    () => `<style>\n${safeCss}\n</style>`
  );
}

const safeJs = jsChunk.code.replace(/<\/script>/gi, '<\\/script>');
html = html.replace(
  /<script\b[^>]*type=["']module["'][^>]*><\/script>/i,
  () => `<script>\n${safeJs}\n</script>`
);

fs.writeFileSync(outFile, html, 'utf8');
const stats = fs.statSync(outFile);
console.log(`Wrote ${outFile} (${(stats.size / 1024).toFixed(1)} KB)`);
