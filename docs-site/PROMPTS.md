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
| The Spanish pages keep up with the English ones | `lib/core/docs-i18n-parity-test.sh` |

## Editing the docs site

`docs-site/` (Astro + Starlight) is one site in two languages: English at the root, Spanish under
`/es/`. The Software / Marketing tracks were removed in #721; every URL they served redirects
(`docs-site/src/redirects.mjs`), and each moved URL moves under `/es/` too.

- **Guides live under their area.** The areas, in sidebar order: `getting-started/`,
  `development/`, `review/`, `ship/`.
  Reference pages (`cli-reference`, `config-and-permissions`, `integrations`, `skills`, `rules`,
  `issues-and-waves`, …)
  stay at the root so links to their anchors keep working. Inside an area the order is: why it
  exists, who does it, which tools plug in, the verbs, the guides. There is no separate tutorials
  section: a step-by-step page is a guide in its area.
- **The look lives in one file.** `docs-site/src/styles/theme.css` holds the palette (the Apple
  System Colors terminal scheme, dark and light), the type scale and the measured contrast ratios:
  one action colour and one marker colour, `--cckit-track`. The typefaces are Roboto Condensed (headings),
  Roboto (text) and Roboto Mono (code), self-hosted through `@fontsource-variable/roboto-condensed`,
  `@fontsource-variable/roboto` and `@fontsource-variable/roboto-mono`. A page
  opens dark when the reader has stored no choice (`docs-site/src/components/ThemeProvider.astro`).
- **The header is Starlight's own.** No Header override: the wordmark, the search, the version
  text and GitHub icon (`SocialIcons.astro`) and the theme picker sit where Starlight puts them.
  The search trigger's text is `search.label` in `src/content/i18n/en.json`.
- **The loop has one page per step** under `src/content/docs/loop/` (plan, build, trace, judge,
  label, ship, bench), listed first in the sidebar. Each card of the home diagram links to its page. A
  step not shipped yet says so in a "Coming" aside with its issue; replace it in the PR that ships
  the step.
- **Talking to an agent is blue.** `--cckit-agent` (and `--cckit-agent-soft`) in
  `src/styles/theme.css`, one value per theme. `src/components/Prompt.astro` (a prompt to copy; a click
  anywhere on it copies) and the `Chat` frame use it; nothing else does. A page
  says what to tell the agent with `<Prompt>`, never a command block: cckit is used through agents.
- **Under every title, one button: "Copy page as Markdown"** (`docs-site/src/components/PageTitle.astro`,
  a Starlight override). It copies the page's title, URL and source. No other panel sits under the
  title; splash pages (the home) have none.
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
- **The home page explains the loop.** `index.mdx` shows `figures/PipelineLoop.astro` and a
  "What's ready" table that names the issue building each step not shipped yet.
  Update that row in the PR that ships the step.
- **No page URL changes without a redirect** in `MOVED` in `docs-site/src/redirects.mjs` (served
  by `redirects` in `astro.config.mjs`). Every target is a page, never another redirect, and no old
  URL is also a page (`lib/core/docs-redirects-test.sh`). The `expect` paths in `benchmarks/*.jsonl`
  follow a moved file in the same commit.

## Spanish parity

The main path exists in English and Spanish, and the two say the same thing. Everything else falls
back to English under `/es/`.

| Rule | How |
| --- | --- |
| **Which pages.** Every page `src/i18n-parity.txt` lists has a Spanish copy at the same path under `src/content/docs/es/`. Today: the home, Getting started, What to ask your agent, the seven loop pages. | Add a page to the list when it joins the main path; write its Spanish copy in the same change. |
| **Same change, both languages.** An edit to a listed English page edits its Spanish copy in the same PR. Never "translation to follow". | Each Spanish page carries `sourceHash:`, the hash of the English page it translates. When the English page changes, the test fails until the Spanish page is updated and stamped again: `bash lib/core/docs-i18n-parity-test.sh --stamp <es page>`. |
| **Same shape.** Both copies have as many `## ` headings, `<Prompt>` boxes and `<Aside>` callouts. | The test counts them. |
| **Spanish links stay in Spanish.** Every internal link on a Spanish page starts with `/es/`; a page that is not translated serves the English fallback there. | The test fails on a link without `/es/`. |
| **Component text comes from the string files.** Fixed text in a component (Prompt, PageTitle, Footer, PipelineLoop) is a `cckit.*` key in `src/content/i18n/en.json` and `es.json`, read with `Astro.locals.t`; never a literal in the component. Both files carry the same keys. | The test compares the keys. |
| **What is not translated.** Ontology words (issue, backlog, wave, worktree, gate, check, captain, report, sprint, trace, judge, case, lap), the loop step names (Plan … Bench), skill names, commands, flags, paths and code. They are the same in both languages so a reader can say them to an agent as written. | Review. In a Spanish `<Prompt>`, the bold ontology word stays in English: *"Muéstrame el **backlog**."* |
| **Voice.** Spanish is neutral Latin American Spanish, tú, short sentences, the same house voice as English. | Review. |

