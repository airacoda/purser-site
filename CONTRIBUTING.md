# Contributing

This repository is public. No private words, names or internal paths in code, commits or pull request text.

`live/` is the source of https://purser.ingleby.com (Cloudflare Pages project `purser-ingleby`): plain static HTML,
no build step. The files at the top of the repository only forward the old address.

Preview: `python3 -m http.server 8080 --directory live`

## Publishing rules

Nothing is published unless `live/` passes `scripts/publish-rules.mjs`. Check it with `node --test tests/*.test.mjs`.

1. `sitemap.xml` lists every page meant for search, and only pages that exist.
2. `robots.txt` names the sitemap and blocks none of them.
3. Each has a title of its own, a meta description and a canonical link to itself.
4. Each has Open Graph and Twitter tags, and the pictures they name exist.
5. None says noindex.
6. Every link from one page of the site to another leads somewhere.
7. `live/` holds only files meant to be served: no notes.

An exception goes in `publish-rules.json` under `allow`, with the page, the rule, a date and a name. It fails once
the date has passed.

## Publishing

With the owner's yes, from a clean copy of `main`: `scripts/publish.sh`. It checks, publishes, then reads every
sitemap address back and compares it with the file. Do not run `wrangler pages deploy` by hand: that skips the check.
