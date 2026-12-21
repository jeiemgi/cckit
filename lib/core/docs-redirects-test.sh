#!/usr/bin/env bash
# docs-redirects-test.sh — the docs site's old URLs (#721), and its address.
#
#   1. Redirects. docs-site/src/redirects.mjs is the map astro.config.mjs serves. Every old URL
#      leads to a page, never to another redirect; no old URL is also a page; and every route
#      #721 removed (the Software entry page, the Marketing and Spanish pages, the design,
#      project-management and QA areas, the effort reference) is in the map. When a built site is
#      present (docs-site/dist), each removed route's page is checked to refresh to its target.
#   2. The old test address. Before cckit.dev the site was served from a vercel.app address. No
#      docs page, component, style or config value may link or redirect to it.
#
# Network-free. Part 1 needs node and is skipped without it.
# Run:  bash lib/core/docs-redirects-test.sh
set -uo pipefail
ROOT=$(CDPATH='' cd -- "$(dirname -- "$0")/../.." && pwd)

fail=0
t() {  # t <label> <got> <want>
  if [ "$2" != "$3" ]; then echo "FAIL: $1 -> got '[$2]' want '[$3]'"; fail=1; else echo "ok: $1"; fi
}

# ── 1. redirects ────────────────────────────────────────────────────────────────────────────────
if command -v node >/dev/null 2>&1; then
  work="$(mktemp -d)"; trap 'rm -rf "$work"' EXIT
  cat > "$work/check.mjs" <<'JS'
import { existsSync, readFileSync } from 'node:fs';
const [, , mod, dist] = process.argv;
const { redirects, pagePaths } = await import(mod);
// Starlight serves every English page under /es/ too (translated, or the English fallback).
const en = pagePaths().filter((p) => !p.startsWith('/es/'));
const pages = new Set([...en, ...en.map((p) => (p === '/' ? '/es/' : `/es${p}`))]);
const map = redirects();
const bare = (u) => u.replace(/#.*$/, '').replace(/\/?$/, '/');
const bad = [];
for (const [from, to] of Object.entries(map)) {
  if (!pages.has(bare(to))) bad.push(`target is not a page: ${from} -> ${to}`);
  if (map[bare(to).replace(/\/$/, '')] !== undefined && bare(to) !== '/') bad.push(`chain: ${from} -> ${to} is itself a redirect`);
  if (pages.has(bare(from))) bad.push(`old URL is still a page: ${from}`);
}
const removed = [
  '/software', '/design', '/design/annotate-the-ui', '/design/ux-audit', '/project-management',
  '/project-management/roles', '/project-management/break-a-feature-into-an-effort',
  '/project-management/plan-pages', '/project-management/light-tasks',
  '/project-management/efforts-and-waves', '/review/qa-lane', '/effort-reference',
  ...['', '/ask-for-changes', '/brand-voice', '/campaigns', '/get-set-up', '/go-live', '/how-we-work',
    '/review-and-approval', '/tools', '/update-a-page', '/where-things-stand', '/who-does-what',
    '/words-you-will-hear', '/write-together', '/your-first-piece'].flatMap((p) => [`/marketing${p}`, `/es/marketing${p}`]),
  '/es/development/waves', '/es/philosophy',
];
for (const r of removed) if (map[r] === undefined) bad.push(`removed route has no redirect: ${r}`);
let built = 0;
if (dist && existsSync(`${dist}/index.html`)) {
  for (const r of removed) {
    const f = `${dist}${r}/index.html`;
    if (!existsSync(f)) { bad.push(`built site has no page for ${r}`); continue; }
    const html = readFileSync(f, 'utf8');
    if (!html.includes(`url=${map[r]}`)) bad.push(`built ${r} does not refresh to ${map[r]}`);
    built++;
  }
}
console.log(`redirects=${Object.keys(map).length} pages=${pages.size} built=${built}`);
for (const b of bad) console.log(`BAD ${b}`);
process.exit(bad.length ? 1 : 0);
JS
  out="$(node "$work/check.mjs" "$ROOT/docs-site/src/redirects.mjs" "$ROOT/docs-site/dist" 2>&1)"; rc=$?
  printf '%s\n' "$out" | grep '^BAD' || true
  t "every old URL leads to a page, none to a redirect ($(printf '%s\n' "$out" | grep '^redirects='))" "$rc" "0"

  # The page list comes from the content files, and a moved URL moves under /es/ too.
  fx="$work/fx"; mkdir -p "$fx/content/docs/a"
  printf -- '---\ntitle: a\n---\n' > "$fx/content/docs/index.mdx"
  printf -- '---\ntitle: b\n---\n' > "$fx/content/docs/a/b.mdx"
  cat > "$work/fx.mjs" <<JS
const { redirects, pagePaths } = await import('$ROOT/docs-site/src/redirects.mjs');
const pages = pagePaths(new URL('file://$fx/content/docs/'));
console.log(pages.join(' '));
const m = redirects(pages);
console.log(m['/es/philosophy'], m['/es/a/b'] ?? 'none');
JS
  out="$(node "$work/fx.mjs" 2>&1)"
  t "page paths come from the content files" "$(printf '%s\n' "$out" | sed -n 1p)" "/ /a/b/"
  t "an old Spanish URL leads to the Spanish page; a live page is not redirected" "$(printf '%s\n' "$out" | sed -n 2p)" "/es/ none"
else
  echo "SKIP: node not available — redirect map not checked"
fi

# ── 2. nothing links or redirects to the old test address ───────────────────────────────────────
# Lines that are comments are skipped: a comment may name the old address to say it is retired.
hits="$(grep -rnE 'vercel\.app' "$ROOT/docs-site/src" "$ROOT/docs-site/public" \
  "$ROOT/docs-site/astro.config.mjs" "$ROOT/docs-site/vercel.json" 2>/dev/null \
  | grep -vE '^[^:]+:[0-9]+:[[:space:]]*(//|/\*|\*|#|\{/\*)' || true)"
t "no vercel.app address in the docs site (${hits:-none})" "$hits" ""
grep -q 'vercel\.app' "$ROOT/README.md" && readme=1 || readme=0
t "no vercel.app address in README.md" "$readme" "0"

[ "$fail" -eq 0 ] && echo "docs-redirects-test: all ok"
exit "$fail"
