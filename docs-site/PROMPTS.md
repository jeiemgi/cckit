# docs-site/ — the documentation site

The Astro site, its media and the `kit-annotate` reference. The old `docs/` folder folded in here
(#603).

| Rule | Check |
| --- | --- |
| The CLI reference lists every verb in `lib/core/verbs.tsv` | `lib/core/verbs-test.sh` |
| The site version matches the release | `release-please-config.json` extra-files; `.release-please-manifest.json` |
| No `docs/` directory comes back | `lib/core/layout-fence.sh` (top-level allowlist) |
| Nothing private is published | the leak fence in `lib/core/check.sh` |
| Every old URL redirects to a page | `lib/core/docs-redirects-test.sh` |

## Editing the docs site

`docs-site/` (Astro + Starlight) is one site in one language, English. The Software / Marketing
tracks and the Spanish locale were removed in #721; every URL they served redirects
(`docs-site/src/redirects.mjs`).

- **Guides live under their area.** The areas, in sidebar order: `getting-started/`,
  `development/`, `review/`, `ship/`. `philosophy/` holds the team page beside `philosophy.mdx`.
  Reference pages (`cli-reference`, `config-and-permissions`, `integrations`, `skills`, `rules`,
  `planning`, `roles`, `issues-and-waves`, `design-ownership`, `qa-lane`, `marketing-profile`, …)
  stay at the root so links to their anchors keep working. Inside an area the order is: why it
  exists, who does it, which tools plug in, the verbs, the guides. There is no separate tutorials
  section: a step-by-step page is a guide in its area.
- **The look lives in one file.** `docs-site/src/styles/theme.css` holds the palette (the Apple
  System Colors terminal scheme, dark and light), the type scale and the measured contrast ratios:
  one action colour and one marker colour, `--cckit-track`. The typeface is Geist and Geist Mono,
  self-hosted through `@fontsource-variable/geist` and `@fontsource-variable/geist-mono`. A page
  opens dark when the reader has stored no choice (`docs-site/src/components/ThemeProvider.astro`).
- **The header is one component and never moves.** `docs-site/src/components/Header.astro` is a
  three-column grid: the wordmark, the search centred on the page, then the right group: version
  text and GitHub icon (`SocialIcons.astro`) and the theme picker. The search trigger's text is
  `search.label` in `src/content/i18n/en.json`. Search controls take their surface and edge from
  `--cckit-field-bg` and `--cckit-field-border`, which hold 3:1 against the page in both themes.
- **The guide header is two stacked blocks** (`docs-site/src/components/TutorialMeta.astro`): the
  "Copy the prompt" banner, then "Before you start". Keep each to one line of text per item.
- **The sidebar is curated.** `sidebar` in `docs-site/astro.config.mjs` lists 42 pages: one
  "Start here" link to the home page, five area groups and a Reference group, every group collapsed
  except the one holding the current page. The sidebar group icons in `theme.css` are matched by
  group order; keep them in step when a group is added or moved. The site has 69 pages. A new page
  is not added to the sidebar by default: link a guide from its area's `more-guides.mdx`
  (`development/`, `review/`) and a reference page from `reference.mdx`.
- **A guide step leads with a conversation window.** `<Chat>`
  (`docs-site/src/components/Chat.astro`) shows what a person says in the agent's chat, the command
  it runs (`ran`, required), the real output and the agent's reply, on one running example, the
  "Bakery site". `<Outcomes>` (`Outcomes.astro`) is the collapsed block under it for outcome tables
  and exit codes. The prose says "your agent" and "in the chat" for the place; it names Claude Code
  or Codex only where a step is true for that product alone. Truth rule: `ran` is a real command
  with real flags, with no literal issue or task number; `output` is real (a Bakery run, a
  read-only verb run there, or a string a test in `scripts/` asserts), trimmed only with a line `…`
  and `<project>` for a path, and is omitted when none of those exists; the reply claims nothing
  the command did not do. Reference pages stay command-first. Authoring notes:
  `docs-site/src/components/README-chat.md`.
- **A wide table renders as record cards.** Write a Markdown table as usual. One with three or
  more columns and a cell over 60 characters becomes a list of cards: the first cell is the
  heading, every other cell a labelled line (a leading `#` index column is folded into the
  heading). Smaller tables stay tables. To keep a grid, wrap the table in
  `<div data-table="grid">` (`docs-site/src/lib/rehype-record-tables.mjs`, tested by
  `lib/core/docs-record-tables-test.sh`).
- **`SearchStart.astro` is the search entry** on the home page. Its chips are defined in that
  file; every chip is a real link, and a script upgrades the click to open search with the chip's
  text. Check each chip's target exists when you edit the list.
- **`tutorial.prerequisites` are full sentences.** An item is a string or `{ text, link, href }`
  (`link` is the words inside `text` that become the link; backticks make inline code), rendered as
  the checklist in `TutorialMeta.astro`.
- **No page URL changes without a redirect** in `MOVED` in `docs-site/src/redirects.mjs` (served
  by `redirects` in `astro.config.mjs`). Every target is a page, never another redirect, and no old
  URL is also a page (`lib/core/docs-redirects-test.sh`). The `expect` paths in `benchmarks/*.jsonl`
  follow a moved file in the same commit.
