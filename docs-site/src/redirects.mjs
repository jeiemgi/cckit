// Old docs URLs and the page each one now lives at, read by `redirects` in astro.config.mjs and
// checked by lib/core/docs-redirects-test.sh. Rules the test enforces: every target is a page,
// never another redirect, and no old URL is also a page. The site builds static, so each entry is
// a meta-refresh page and an #anchor on the old URL is lost.
//
// No imports beyond node:fs, so the test can load this file without the site's dependencies.
import { readdirSync } from 'node:fs';

const MARKETING_PAGES = [
  '', 'ask-for-changes', 'brand-voice', 'campaigns', 'get-set-up', 'go-live', 'how-we-work',
  'review-and-approval', 'tools', 'update-a-page', 'where-things-stand', 'who-does-what',
  'words-you-will-hear', 'write-together', 'your-first-piece',
];

export const MOVED = {
  // Renames before the domain tracks were dropped; targets retargeted so none is a redirect.
  '/adoption': '/getting-started/existing-repo/',
  '/check-your-platform': '/getting-started/install/',
  '/copilot': '/development/waves/',
  '/debug': '/development/browser-debug/',
  '/efforts-and-waves': '/issues-and-waves/',
  '/github-cycle': '/development/',
  '/guides': '/reference/',
  '/how-to-read': '/tags/',
  '/initialize': '/getting-started/initialize/',
  '/install': '/getting-started/install/',
  '/multi-session': '/development/many-sessions/',
  '/releasing': '/ship/releasing/',
  '/review-gates': '/review/gates/',
  '/review-pages': '/plan-pages/',
  '/run-your-first-lifecycle': '/getting-started/initialize/',
  '/security': '/review/secret-guard/',
  '/tutorials': '/',
  '/tutorials/add-your-own-integration': '/development/add-your-own-integration/',
  '/tutorials/adopt-cckit-in-an-existing-repo': '/getting-started/existing-repo/',
  '/tutorials/break-a-feature-into-an-effort': '/split-a-feature/',
  '/tutorials/control-what-claude-code-can-do': '/review/control-what-agents-can-do/',
  '/tutorials/debug-a-web-page-with-claude-code': '/development/browser-debug/',
  '/tutorials/drive-claude-code-headless-in-ci': '/development/headless-in-ci/',
  '/tutorials/extend-claude-code-with-skills': '/development/extend-with-skills/',
  '/tutorials/find-code-with-a-code-graph': '/development/code-graph/',
  '/tutorials/have-an-agent-review-before-a-merge': '/review/agent-review/',
  '/tutorials/keep-private-data-out-of-ai-commits': '/review/keep-private-data-out/',
  '/tutorials/run-checks-with-cckit-hooks': '/development/checks-with-hooks/',
  '/tutorials/run-claude-code-unattended': '/development/run-unattended/',
  '/tutorials/run-issues-in-parallel-with-a-wave': '/development/run-a-wave-in-parallel/',
  '/tutorials/run-one-objective-unattended': '/development/run-one-objective-unattended/',
  '/tutorials/set-up-cckit-in-a-repo': '/getting-started/initialize/',
  '/tutorials/stop-claude-committing-secrets': '/review/stop-committing-secrets/',
  '/tutorials/summarize-long-files-with-a-local-model': '/development/local-model-digest/',
  '/tutorials/take-a-github-issue-to-a-merged-pr': '/development/issue-to-merged-pr/',
  '/tutorials/use-cckit-with-codex': '/getting-started/codex/',
  '/update': '/getting-started/update/',
  '/wave': '/development/waves/',

  // The domain tracks (#721): the Software entry page, the design, project-management and QA areas,
  // and the effort reference became root Reference pages; the Marketing track became one page.
  '/software': '/',
  '/design': '/design-ownership/',
  '/design/annotate-the-ui': '/annotate-the-ui/',
  '/design/ux-audit': '/ux-audit/',
  '/project-management': '/planning/',
  '/project-management/roles': '/roles/',
  '/project-management/break-a-feature-into-an-effort': '/split-a-feature/',
  '/project-management/plan-pages': '/plan-pages/',
  '/project-management/light-tasks': '/light-tasks/',
  '/project-management/efforts-and-waves': '/issues-and-waves/',
  '/review/qa-lane': '/qa-lane/',
  '/effort-reference': '/issues-and-waves/',
  ...Object.fromEntries(
    MARKETING_PAGES.map((p) => [p ? `/marketing/${p}` : '/marketing', '/marketing-profile/']),
  ),
};

/** Every page's URL path, from the content files: `development/waves.mdx` -> `/development/waves/`. */
export function pagePaths(dir = new URL('./content/docs/', import.meta.url)) {
  const out = [];
  const walk = (base, rel) => {
    for (const e of readdirSync(new URL(rel, base), { withFileTypes: true })) {
      if (e.isDirectory()) walk(base, `${rel}${e.name}/`);
      else if (/\.mdx?$/.test(e.name)) {
        const slug = `${rel}${e.name.replace(/\.mdx?$/, '')}`.replace(/(^|\/)index$/, '');
        out.push(slug ? `/${slug}/` : '/');
      }
    }
  };
  walk(dir, '');
  return out.sort();
}

/**
 * The full map. The site had a Spanish locale until #721: every page had a copy under /es/ (an
 * English fallback, or the Spanish Marketing page). Each such URL leads to the page it copied.
 */
export function redirects(pages = pagePaths()) {
  const map = { ...MOVED, '/es': '/' };
  for (const [from, to] of Object.entries(MOVED)) map[`/es${from}`] = to;
  for (const p of pages) if (p !== '/') map[`/es${p.replace(/\/$/, '')}`] = p;
  return map;
}
