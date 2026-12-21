import { readFileSync } from 'node:fs';
import { defineConfig } from 'astro/config';
import { unified } from '@astrojs/markdown-remark';
import starlight from '@astrojs/starlight';
import starlightDocSearch from '@astrojs/starlight-docsearch';
import react from '@astrojs/react';
import sitemap from '@astrojs/sitemap';
import rehypeExternalLinks from 'rehype-external-links';
import rehypeRecordTables from './src/lib/rehype-record-tables.mjs';
import { redirects } from './src/redirects.mjs';

// .env files are NOT injected into process.env inside astro.config.mjs. Vercel DOES populate
// process.env from the project's env vars at build, so prefer that; locally, fall back to parsing
// docs-site/.env directly (no vite/dotenv dependency needed). Used only for the DocSearch creds below.
const readDotenv = (name) => {
  try {
    const m = readFileSync(new URL('./.env', import.meta.url), 'utf8').match(
      new RegExp('^' + name + '=(.*)$', 'm'),
    );
    return m ? m[1].trim() : undefined;
  } catch {
    return undefined;
  }
};
const envVar = (name) => process.env[name] ?? readDotenv(name);

// Documented version, shown as a header badge so readers know which cckit version these docs
// describe (and can jump to older docs via the tagged releases). Read from THIS package.json —
// version-bump.sh keeps it in lockstep with the root version + git tags. Reading the local file
// (not the repo root) keeps the build self-contained: Vercel's project root is docs-site, so the
// repo root isn't uploaded on a CLI deploy.
const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));

// Dev-only annotation toolbar: register the Footer override ONLY outside production, so the
// `agentation` island is never collected into `astro build` output (a runtime DEV gate still ships
// the chunk; gating at config time keeps it out entirely).
const DEV = process.env.NODE_ENV !== 'production';

// Algolia DocSearch — replaces the default Pagefind search when configured. The three values are
// public, client-side DocSearch credentials (the API key is search-only); they're read from env so
// they aren't committed and so the build works (falls back to Pagefind) until they're set. Provide
// them in docs-site/.env locally and in the Vercel project settings for production.
const ALGOLIA = {
  appId: envVar('ALGOLIA_APP_ID'),
  apiKey: envVar('ALGOLIA_SEARCH_API_KEY') || envVar('ALGOLIA_API_KEY'),
  indexName: envVar('ALGOLIA_INDEX_NAME'),
};
const HAS_DOCSEARCH = Boolean(ALGOLIA.appId && ALGOLIA.apiKey && ALGOLIA.indexName);

// Analytics + Search Console — same optional-env pattern as Algolia above: both are no-ops until
// set, so the build never breaks for a fresh clone. GA4 is free with no event cap (unlike Vercel's
// own Web Analytics, which pauses collection once the Hobby plan's monthly cap is hit), which is
// why it's the traffic layer here; Vercel Speed Insights (added below, near-zero setup since the
// site is already on Vercel) covers Core Web Vitals instead.
const GA_MEASUREMENT_ID = envVar('PUBLIC_GA_MEASUREMENT_ID');
const GSC_VERIFICATION = envVar('PUBLIC_GSC_VERIFICATION');

// https://astro.build/config
export default defineConfig({
  // Live domain. cckit.dev is the production canonical home; canonical + OG resolve
  // against it. cckit.vercel.app and www.cckit.dev redirect here (308, set on the Vercel project).
  site: 'https://cckit.dev',
  // Keep old docs URLs alive after renames and removals: the map, and the rules it keeps, are in
  // src/redirects.mjs (checked by lib/core/docs-redirects-test.sh).
  redirects: redirects(),
  vite: { define: { __CCKIT_VERSION__: JSON.stringify(pkg.version) } },
  // External links open in a new tab (safely) and get an "opens externally" icon via CSS
  // (a[target="_blank"] in theme.css). Relative in-site links are untouched.
  // Astro 7 made Satteri the default Markdown processor; keep rendering on the `unified`
  // (remark/rehype) processor so output is byte-identical to Astro 6 and the rehype plugin below
  // still applies. `markdown.rehypePlugins` is the deprecated spelling of exactly this.
  markdown: {
    processor: unified({
      rehypePlugins: [
        [rehypeExternalLinks, { target: '_blank', rel: ['noopener', 'noreferrer'] }],
        // A table of records (3+ columns, a long cell) renders as record cards, not a grid (#494).
        rehypeRecordTables,
      ],
    }),
  },
  integrations: [
    react(),
    starlight({
      title: 'cckit',
      // Algolia DocSearch (when ALGOLIA_* env vars are set); otherwise the default Pagefind search.
      plugins: HAS_DOCSEARCH
        ? [
            starlightDocSearch({
              appId: ALGOLIA.appId,
              apiKey: ALGOLIA.apiKey,
              indexName: ALGOLIA.indexName,
              // Send search events (clicks, conversions) to the DocSearch index.
              insights: true,
            }),
          ]
        : [],
      // Wrap long code lines instead of a horizontal scrollbar (the long copilot prompts especially).
      expressiveCode: { defaultProps: { wrap: true } },
      // Header version badge — prepended to the social icons (see src/components/SocialIcons.astro).
      // Footer override mounts the dev-only annotation toolbar (stripped from production).
      components: {
        SocialIcons: './src/components/SocialIcons.astro',
        // Footer override is ALWAYS on (it carries the standing legal disclaimer). The dev-only
        // Agentation toolbar lives in a SEPARATE override (PageSidebar) that's registered only in
        // dev, so its island is never collected into the production build.
        Footer: './src/components/Footer.astro',
        // Head override swaps the single global og.png for a per-page generated card
        // (/og/<id>.png). Its per-page og:image/twitter:image replace the global ones below.
        Head: './src/components/Head.astro',
        // Header override lays out the top bar: wordmark, centred search, version, GitHub and theme
        // (src/components/Header.astro).
        Header: './src/components/Header.astro',
        // ThemeProvider override: a page opens dark when the reader has not chosen a theme.
        ThemeProvider: './src/components/ThemeProvider.astro',
        ...(DEV ? { PageSidebar: './src/components/DevAnnotate.astro' } : {}),
      },
      description: "You decide what gets made and you approve it; agents do the work in between. cckit is the process that keeps that work in order: each piece is planned, made in its own space, reviewed and approved, and GitHub keeps the record. A command-line tool and a set of skills for Claude Code and other agents.",
      social: [{ icon: 'github', label: 'GitHub', href: 'https://github.com/jeiemgi/cckit' }],
      favicon: '/favicon.svg',
      // SEO / social share. Starlight emits canonical, description, sitemap, and title/OG tags from
      // `site` + page frontmatter; the per-page og:image/twitter:image are emitted by the Head
      // override (src/components/Head.astro) so each page gets its own generated card.
      head: [
        // Algolia site verification — lets the Algolia Crawler confirm ownership of the site.
        { tag: 'meta', attrs: { name: 'algolia-site-verification', content: '9E796471F3020A1F' } },
        { tag: 'meta', attrs: { property: 'og:type', content: 'website' } },
        // Google Search Console ownership verification (meta-tag method) — set PUBLIC_GSC_VERIFICATION
        // to the content value Search Console gives you when adding cckit.dev as a property.
        ...(GSC_VERIFICATION
          ? [{ tag: 'meta', attrs: { name: 'google-site-verification', content: GSC_VERIFICATION } }]
          : []),
        // GA4 — set PUBLIC_GA_MEASUREMENT_ID (a "G-XXXXXXX" id) in Vercel project env vars to enable.
        // Google Consent Mode v2: consent defaults to DENIED before gtag loads, so GA sends only
        // cookieless "modeled" pings and sets no identifiers/cookies until the visitor accepts via
        // the ConsentBanner (src/components/ConsentBanner.astro, mounted from Footer.astro). A stored
        // 'granted' choice is re-applied here — early, before the first `config` ping — so returning
        // opted-in visitors are tracked from the first hit without re-prompting.
        ...(GA_MEASUREMENT_ID
          ? [
              { tag: 'script', attrs: { async: true, src: `https://www.googletagmanager.com/gtag/js?id=${GA_MEASUREMENT_ID}` } },
              {
                tag: 'script',
                content:
                  `window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}` +
                  `gtag('consent','default',{ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied',analytics_storage:'denied',wait_for_update:500});` +
                  `try{if(localStorage.getItem('cckit-consent')==='granted'){gtag('consent','update',{analytics_storage:'granted'});}}catch(e){}` +
                  `gtag('js',new Date());gtag('config','${GA_MEASUREMENT_ID}');`,
              },
            ]
          : []),
      ],
      // The Designer owns the visual theme — this file is the single hook (elegant + sober,
      // never Claude/Anthropic colors). Placeholder until the Designer's spec lands.
      customCss: ['./src/styles/theme.css'],
      // One sidebar. A link to the home page, then the areas in the order a team works in, then
      // Reference. Every group is collapsed; Starlight opens the group that holds the current page.
      // A page not listed here is linked from its area's "More guides" page or from /reference/,
      // and search covers all of them.
      sidebar: [
        { label: 'Start here', link: '/' },
        { label: 'Philosophy', collapsed: true, items: [
          { label: 'The idea', slug: 'philosophy' },
          { label: 'The team: you and the agents', slug: 'philosophy/the-team' },
        ]},
        { label: 'Getting started', collapsed: true, items: [
          { label: 'What you set up, and why', slug: 'getting-started' },
          { label: 'Install and check', slug: 'getting-started/install' },
          { label: 'Initialize a project', slug: 'getting-started/initialize' },
          { label: 'Add cckit to an existing repo', slug: 'getting-started/existing-repo' },
          { label: 'Use cckit with Codex', slug: 'getting-started/codex' },
          { label: 'Update a project', slug: 'getting-started/update' },
        ]},
        { label: 'Development', collapsed: true, items: [
          { label: 'How one change is built', slug: 'development' },
          { label: 'Take an issue to merged', slug: 'development/issue-to-merged-pr' },
          { label: 'Run work in parallel waves', slug: 'development/waves' },
          { label: 'Many sessions, one repository', slug: 'development/many-sessions' },
          { label: 'Let the agent see the page', slug: 'development/browser-debug' },
          { label: 'More development guides', slug: 'development/more-guides' },
        ]},
        { label: 'Review', collapsed: true, items: [
          { label: 'Why nothing merges unreviewed', slug: 'review' },
          { label: 'Choose your gate command', slug: 'review/gate-command' },
          { label: 'Turn repeated findings into checks', slug: 'review/gates' },
          { label: 'The secret guard', slug: 'review/secret-guard' },
          { label: 'Agent review before a merge', slug: 'review/agent-review' },
          { label: 'More review guides', slug: 'review/more-guides' },
        ]},
        { label: 'Ship', collapsed: true, items: [
          { label: 'Why merging is a decision', slug: 'ship' },
          { label: 'Merge, close and clean up', slug: 'ship/merge-and-close' },
          { label: 'Cut a release', slug: 'ship/releasing' },
        ]},
        { label: 'Reference', collapsed: true, items: [
          { label: 'CLI reference', slug: 'cli-reference' },
          { label: 'Config and permissions', slug: 'config-and-permissions' },
          { label: 'Integrations', slug: 'integrations' },
          { label: 'Skills cckit ships', slug: 'skills' },
          { label: 'Rules cckit ships', slug: 'rules' },
          { label: 'How work is written down', slug: 'planning' },
          { label: 'Tech lead, PM and captain', slug: 'roles' },
          { label: 'Issues and waves', slug: 'issues-and-waves' },
          { label: 'Waves reference', slug: 'wave-reference' },
          { label: 'Split a feature into issues', slug: 'split-a-feature' },
          { label: 'Plans you answer on a page', slug: 'plan-pages' },
          { label: 'Tasks without GitHub issues', slug: 'light-tasks' },
          { label: 'Design questions and the designer', slug: 'design-ownership' },
          { label: 'Annotate the running interface', slug: 'annotate-the-ui' },
          { label: 'Run a UX audit', slug: 'ux-audit' },
          { label: 'QA on a running stack', slug: 'qa-lane' },
          { label: 'The marketing profile', slug: 'marketing-profile' },
          { label: 'All reference pages', slug: 'reference' },
        ]},
      ],
    }),
    // Starlight uses this sitemap integration instead of its default when one is present. Keep the
    // /social/ export templates (IG feed + story cards) out of the sitemap — they're internal
    // manual-post assets, not pages we want crawled or indexed.
    sitemap({ filter: (page) => !new URL(page).pathname.includes('/social/') }),
  ],
});
