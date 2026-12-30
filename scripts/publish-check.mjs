// After a publish: every address in the sitemap must answer 200 with the same bytes as the file in the folder.
// The bytes are compared because this site answers an unknown address with the home page and 200.
//
//   node scripts/publish-check.mjs live https://purser.ingleby.com
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export async function wrongPages(dir, origin, { get = fetch, tries = 6, wait = 10_000 } = {}) {
  let left = [...readFileSync(join(dir, 'sitemap.xml'), 'utf8').matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => new URL(m[1]).pathname);
  if (!left.length) throw new Error('the sitemap lists no address');
  let bad = [];
  for (let n = 1; n <= tries && left.length; n += 1) {
    if (n > 1) await new Promise((r) => setTimeout(r, wait));
    bad = [];
    for (const path of left) {
      const want = readFileSync(join(dir, path, 'index.html'), 'utf8');
      try {
        const r = await get(new URL(path, origin).href, { redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(20_000) });
        if (r.status !== 200) bad.push({ path, why: `answers ${r.status}` });
        else if ((await r.text()) !== want) bad.push({ path, why: 'is not the page that was published' });
      } catch { bad.push({ path, why: 'no answer' }); }
    }
    left = bad.map((b) => b.path);
  }
  return bad.map((b) => `${b.path} ${b.why}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [dir, origin] = process.argv.slice(2);
  if (!dir || !origin) { console.error('usage: publish-check.mjs DIR ORIGIN'); process.exit(2); }
  const bad = await wrongPages(dir, origin);
  if (bad.length) {
    console.error(`published, but:\n${bad.join('\n')}\nThe new version IS live. Way back: Cloudflare dashboard, Pages, this project, Deployments, the last good one, Rollback.`);
    process.exit(1);
  }
  console.log('every sitemap address serves the published page');
}
