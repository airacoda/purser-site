// The gate: live/ passes the publishing rules, or nothing is published.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { check } from '../scripts/publish-rules.mjs';
import { wrongPages } from '../scripts/publish-check.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const live = join(root, 'live');
const O = 'https://purser.ingleby.com';
const rules = JSON.parse(readFileSync(join(root, 'publish-rules.json'), 'utf8'));
// Everything in live/ is served to anyone, so only these kinds of file belong there.
const SERVED = /(\.(html|css|svg|woff2|png|xml|txt)|^_headers|\/_headers)$/;

test('the site passes the publishing rules', () => assert.deepEqual(check(live, O, rules), []));

test('the published folder holds only files meant to be served', () => {
  const files = readdirSync(live, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name);
  assert.deepEqual(files.filter((f) => f.startsWith('.') || !SERVED.test(f)), []);
});

test('the rules stop a bad page', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gate-'));
  try {
    writeFileSync(join(dir, 'index.html'), '<title></title><a href="/nowhere">x</a>');
    const found = new Set(check(dir, O).map((f) => f.rule));
    for (const rule of ['sitemap', 'robots', 'title', 'description', 'canonical', 'social', 'link']) assert.ok(found.has(rule), rule);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the read-back wants the published bytes, not just a 200', async () => {
  const answer = (status, body) => async () => ({ status, text: async () => body });
  const same = async (url) => ({ status: 200, text: async () => readFileSync(join(live, new URL(url).pathname, 'index.html'), 'utf8') });
  assert.deepEqual(await wrongPages(live, O, { get: same }), []);
  assert.equal((await wrongPages(live, O, { get: answer(200, 'the home page'), tries: 1 })).length, 3);
  assert.deepEqual((await wrongPages(live, O, { get: answer(404, ''), tries: 1 }))[0], '/ answers 404');
});
