// Packs the built game into one HTML file that works when opened straight
// from a folder, with no web server:
//
//   npm run build:single
//
// The result is dist/fight-friends.html. Send it to a friend; they open it
// with a double click.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dist = 'dist';
let html = readFileSync(join(dist, 'index.html'), 'utf8');

// Put each script file's code inside the page itself.
let inlined = 0;
html = html.replace(
  /<script([^>]*)\ssrc="([^"]+)"([^>]*)><\/script>/g,
  (_tag, before: string, src: string, after: string) => {
    const code = readFileSync(join(dist, src), 'utf8')
      // Code that contains "</script" would end the tag early.
      .replace(/<\/script/gi, '<\\/script');
    inlined++;
    const attrs = `${before}${after}`.replace(/\scrossorigin(="[^"]*")?/g, '');
    return `<script${attrs}>\n${code}\n</script>`;
  },
);

if (inlined === 0) {
  console.error('No script was found in dist/index.html. Run "npm run build" first.');
  process.exit(1);
}

const out = join(dist, 'fight-friends.html');
writeFileSync(out, html);
console.log(`Wrote ${out} (${Math.round(html.length / 1024)} KB). It works on its own.`);
