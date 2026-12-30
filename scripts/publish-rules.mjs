// Publishing rules: discoverability (X4-003). Checks a built site before it is published. No dependencies.
//
//   node publish-rules.mjs SITE_DIR ORIGIN [rules.json]
//
// rules.json (all optional):
//   private  path prefixes that are behind a login or otherwise not for search, e.g. ["/example-private/"]
//   posts    path prefix whose pages are blog posts, e.g. "/blog/"
//   held     path prefixes where a page may hold itself back from search with noindex, e.g. ["/moonshots/"]; it is then not listed
//   allow    [{ "page": "/x/", "rule": "title", "until": "2027-01-31", "who": "name" }]; a dated entry that has passed fails
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : null);
const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
const isFile = (p) => existsSync(p) && statSync(p).isFile();
const decode = (s) => s.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n)).replace(/&quot;/g, '"').replace(/&amp;/g, '&');
const attrs = (tag) => Object.fromEntries([...tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map((m) => [m[1].toLowerCase(), decode(m[2] ?? m[3])]));
const tags = (html, name) => [...html.matchAll(new RegExp(`<${name}\\b(?:"[^"]*"|'[^']*'|[^>"'])*>`, 'gi'))].map((m) => attrs(m[0]));

/** dist/a/index.html is served at /a/, dist/b.html at /b (Cloudflare Pages drops the .html). */
export const pathOf = (file) => `/${file}`.replace(/\/index\.html$/, '/').replace(/\.html$/, '');

function redirectsIn(text) {
  return (text || '').split('\n').map((l) => l.trim().split(/\s+/)).filter((p) => p[0]?.startsWith('/') && /^30\d$/.test(p[2] ?? '302'))
    .map(([from]) => (from.endsWith('*') ? { prefix: from.slice(0, -1) } : { exact: from }));
}

/** Does a robots value keep the page out of search? "noindex" or "none" as a directive of its own, maybe after a robot's name
 *  ("googlebot: noindex"). In "max-image-preview:none" the word is another directive's value. */
const keepsOut = (value) => value.split(',').some((d) => /^\s*(?:(?!max-|unavailable_after)[\w-]+:\s*)?(noindex|none)\s*$/i.test(d));

/** The paths _headers sends X-Robots-Tag noindex for. Rules for a full URL (the *.pages.dev copies) are not our pages. */
function headerNoindexIn(text) {
  const patterns = [];
  let rule = null;
  for (const line of (text || '').split('\n')) {
    if (/^\S/.test(line)) rule = line.startsWith('/') ? line.trim() : null;
    else if (rule && keepsOut(/^\s+x-robots-tag:(.*)$/i.exec(line)?.[1] ?? '')) patterns.push(new RegExp(`^${rule.split(/\*|:\w+/).map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`));
  }
  return patterns;
}

export function check(dist, origin, rules = {}, today = new Date().toISOString().slice(0, 10)) {
  const faults = [];
  const fault = (rule, page, text) => faults.push({ rule, page, text });
  const redirects = redirectsIn(read(join(dist, '_redirects')));
  const redirected = (p) => redirects.some((r) => (r.exact ? r.exact === p : p.startsWith(r.prefix)));
  const isPrivate = (p) => (rules.private ?? []).some((x) => p.startsWith(x));
  const fileFor = (p) => {
    const rel = decodeURIComponent(p).replace(/^\//, '');
    return [rel, join(rel, 'index.html'), `${rel}.html`].map((f) => join(dist, f)).find(isFile);
  };
  const pages = walk(dist).map((f) => relative(dist, f)).filter((f) => f.endsWith('.html') && f !== '404.html')
    .map((f) => ({ path: pathOf(f), html: readFileSync(join(dist, f), 'utf8') })).filter((p) => !redirected(p.path) && !isPrivate(p.path)).sort((a, b) => (a.path < b.path ? -1 : 1));
  const headerNoindex = headerNoindexIn(read(join(dist, '_headers')));
  const sentNoindex = (p) => headerNoindex.some((r) => r.test(p));
  const noindex = (html, path) => sentNoindex(path) || tags(html, 'meta').some((m) => /^(robots|googlebot)$/i.test(m.name ?? '') && keepsOut(m.content ?? ''));
  const held = new Set(pages.filter((p) => (rules.held ?? []).some((x) => p.path.startsWith(x)) && noindex(p.html, p.path)).map((p) => p.path));

  const xml = read(join(dist, 'sitemap.xml'));
  const listed = [...(xml ?? '').matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1]);
  if (!listed.length) fault('sitemap', '/sitemap.xml', 'missing or empty');
  for (const u of listed) if (!u.startsWith(`${origin}/`) || !pages.some((p) => `${origin}${p.path}` === u)) fault('sitemap', u.replace(origin, ''), 'listed, but not a page built here');
  for (const p of pages) {
    const isListed = listed.includes(`${origin}${p.path}`);
    if (held.has(p.path) && isListed) fault('sitemap', p.path, 'listed, but says noindex');
    else if (!held.has(p.path) && listed.length && !isListed) fault('sitemap', p.path, 'built, but not listed');
  }

  const robots = read(join(dist, 'robots.txt'));
  if (!robots) fault('robots', '/robots.txt', 'missing');
  else {
    if (!robots.includes(`Sitemap: ${origin}/sitemap.xml`)) fault('robots', '/robots.txt', 'does not name the sitemap');
    const blocked = [...robots.matchAll(/^\s*disallow:\s*(\S+)/gim)].map((m) => m[1]);
    for (const p of pages) if (blocked.some((b) => p.path.startsWith(b.replace(/\*.*$/, '')))) fault('robots', p.path, 'blocked by robots.txt');
  }

  const titles = new Map();
  for (const { path, html } of pages) {
    const meta = tags(html, 'meta');
    const value = (k) => meta.find((m) => m.name === k || m.property === k)?.content?.trim();
    const title = decode(/<title>([^<]*)<\/title>/i.exec(html)?.[1] ?? '').trim();
    if (!title) fault('title', path, 'no title');
    else if (titles.has(title)) fault('title', path, `same title as ${titles.get(title)}`);
    else titles.set(title, path);
    if (!value('description')) fault('description', path, 'no meta description');
    const canonical = tags(html, 'link').find((l) => l.rel === 'canonical')?.href;
    if (canonical !== `${origin}${path}`) fault('canonical', path, `canonical is ${canonical ?? 'missing'}`);
    for (const k of ['og:title', 'og:description', 'og:image', 'og:url', 'twitter:card', 'twitter:image']) if (!value(k)) fault('social', path, `no ${k}`);
    for (const k of ['og:image', 'twitter:image']) {
      const v = value(k);
      if (v?.startsWith(`${origin}/`) && !fileFor(new URL(v).pathname)) fault('social', path, `${k} does not exist: ${v}`);
    }
    if (!held.has(path) && noindex(html, path)) fault('noindex', path, sentNoindex(path) ? 'sent noindex by _headers' : 'says noindex');
    if (rules.posts && path.startsWith(rules.posts) && path !== rules.posts) {
      const data = [...html.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)].flatMap((m) => { try { return [JSON.parse(m[1])].flat().flatMap((d) => d['@graph'] ?? d); } catch { return []; } });
      const post = data.find((d) => d['@type'] === 'BlogPosting');
      if (!post?.headline || !post?.datePublished || !post?.author) fault('blogposting', path, 'no BlogPosting data with headline, date and author');
    }
  }

  // A link from one of our pages to another must lead somewhere. Private pages may be linked, but are not read.
  for (const { path, html } of pages) {
    const body = html.replace(/<script\b[\s\S]*?<\/script>/gi, '').replace(/<!--[\s\S]*?-->/g, '');
    for (const { href } of tags(body, 'a')) {
      if (!href || href.startsWith('#')) continue;
      let u; try { u = new URL(href, `${origin}${path}`); } catch { fault('link', path, `unreadable link ${href}`); continue; }
      if (u.origin !== origin || isPrivate(u.pathname) || redirected(u.pathname) || fileFor(u.pathname)) continue;
      fault('link', path, `broken link ${u.pathname}`);
    }
  }

  const allow = rules.allow ?? [];
  for (const a of allow) if (!a.until || !a.who || a.until < today) fault('allow', a.page, `allow-list entry for "${a.rule}" has no date or name, or its date has passed`);
  return faults.filter((f) => f.rule === 'allow' || !allow.some((a) => a.page === f.page && a.rule === f.rule));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [dist, origin, file] = process.argv.slice(2);
  if (!dist || !origin) { console.error('usage: publish-rules.mjs SITE_DIR ORIGIN [rules.json]'); process.exit(2); }
  const faults = check(dist, origin, file ? JSON.parse(readFileSync(file, 'utf8')) : {});
  for (const f of faults) console.error(`${f.rule}: ${f.page}: ${f.text}`);
  console.log(faults.length ? `discoverability: ${faults.length} fault(s), nothing is published` : 'discoverability: pass');
  process.exit(faults.length ? 1 : 0);
}
