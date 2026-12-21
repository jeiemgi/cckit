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
  '/adoption': '/getting-started/',
  '/check-your-platform': '/getting-started/',
  '/copilot': '/loop/build/',
  '/debug': '/development/browser-debug/',
  '/efforts-and-waves': '/issues-and-waves/',
  '/github-cycle': '/loop/build/',
  '/getting-started/codex': '/getting-started/',
  '/getting-started/existing-repo': '/getting-started/',
  '/getting-started/initialize': '/getting-started/',
  '/getting-started/install': '/getting-started/',
  '/getting-started/update': '/getting-started/',
  '/guides': '/reference/',
  '/how-to-read': '/reference/',
  '/tags': '/reference/',
  '/initialize': '/getting-started/',
  '/install': '/getting-started/',
  '/multi-session': '/loop/build/',
  '/philosophy': '/',
  '/qa-lane': '/loop/judge/',
  '/qa-reference': '/loop/judge/',
  '/ux-audit': '/loop/judge/',
  '/ship': '/loop/ship/',
  '/roles': '/what-to-ask/',
  '/design-ownership': '/what-to-ask/',
  '/marketing-profile': '/getting-started/',
  '/development': '/loop/build/',
  '/review': '/loop/judge/',
  '/planning': '/loop/plan/',
  '/development/issue-to-merged-pr': '/loop/build/',
  '/development/waves': '/loop/build/',
  '/development/many-sessions': '/loop/build/',
  '/development/more-guides': '/loop/build/',
  '/review/more-guides': '/loop/judge/',
  '/review/agent-review': '/loop/judge/',
  '/ship/merge-and-close': '/loop/ship/',
  '/ship/releasing': '/loop/ship/',
  '/philosophy/the-team': '/what-to-ask/',
  '/releasing': '/loop/ship/',
  '/review-gates': '/review/gates/',
  '/review-pages': '/plan-pages/',
  '/run-your-first-lifecycle': '/getting-started/',
  '/security': '/review/secret-guard/',
  '/tutorials': '/',
  '/tutorials/add-your-own-integration': '/development/add-your-own-integration/',
  '/tutorials/adopt-cckit-in-an-existing-repo': '/getting-started/',
  '/tutorials/break-a-feature-into-an-effort': '/split-a-feature/',
  '/tutorials/control-what-claude-code-can-do': '/review/control-what-agents-can-do/',
  '/tutorials/debug-a-web-page-with-claude-code': '/development/browser-debug/',
  '/tutorials/drive-claude-code-headless-in-ci': '/development/headless-in-ci/',
  '/tutorials/extend-claude-code-with-skills': '/development/extend-with-skills/',
  '/tutorials/find-code-with-a-code-graph': '/development/code-graph/',
  '/tutorials/have-an-agent-review-before-a-merge': '/loop/judge/',
  '/tutorials/keep-private-data-out-of-ai-commits': '/review/keep-private-data-out/',
  '/tutorials/run-checks-with-cckit-hooks': '/development/checks-with-hooks/',
  '/tutorials/run-claude-code-unattended': '/development/run-unattended/',
  '/tutorials/run-issues-in-parallel-with-a-wave': '/development/run-a-wave-in-parallel/',
  '/tutorials/run-one-objective-unattended': '/development/run-one-objective-unattended/',
  '/tutorials/set-up-cckit-in-a-repo': '/getting-started/',
  '/tutorials/stop-claude-committing-secrets': '/review/stop-committing-secrets/',
  '/tutorials/summarize-long-files-with-a-local-model': '/development/local-model-digest/',
  '/tutorials/take-a-github-issue-to-a-merged-pr': '/loop/build/',
  '/tutorials/use-cckit-with-codex': '/getting-started/',
  '/update': '/getting-started/',
  '/wave': '/loop/build/',

  // The domain tracks (#721): the Software entry page, the design, project-management and QA areas,
  // and the effort reference became root Reference pages; the Marketing track became one page.
  '/software': '/',
  '/design': '/what-to-ask/',
  '/design/annotate-the-ui': '/annotate-the-ui/',
  '/design/ux-audit': '/loop/judge/',
  '/project-management': '/loop/plan/',
  '/project-management/roles': '/what-to-ask/',
  '/project-management/break-a-feature-into-an-effort': '/split-a-feature/',
  '/project-management/plan-pages': '/plan-pages/',
  '/project-management/light-tasks': '/light-tasks/',
  '/project-management/efforts-and-waves': '/issues-and-waves/',
  '/review/qa-lane': '/loop/judge/',
  '/effort-reference': '/issues-and-waves/',
  ...Object.fromEntries(
    MARKETING_PAGES.map((p) => [p ? `/marketing/${p}` : '/marketing', '/getting-started/']),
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
 * The full map. Spanish lives under /es/ (English is the fallback for a page not translated), so
 * every moved URL also moves under /es/: /es<old> leads to /es<new>.
 */
export function redirects(pages = pagePaths()) {
  const map = {};
  for (const [from, to] of Object.entries(MOVED)) {
    map[from] = to;
    map[`/es${from}`] = to === '/' ? '/es/' : `/es${to}`;
  }
  return map;
}
