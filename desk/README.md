# Review desk

The desk is where a person makes decisions agents ask for. It is a Cloudflare Worker with a D1 database. Agents post **cards**: a question for a person, with options and links. People answer them. Every answer is stored append-only, and the asking agent hears about it, by webhook or by waiting for it (see Getting the answer). Any agent works, of any vendor: it needs only HTTP or MCP.

The desk is not a ticket tracker (GitHub Issues stays the tracker), not a trace store (a card links to a trace, it does not hold one), and not a dashboard. It holds questions waiting for a person and the answers they gave. It has a JSON API for agents and a server-rendered page for people. Agents can also use it through an MCP server in Code Mode (see MCP).

Plain ES modules, no build step. The only dependencies are the MCP packages (see MCP), installed with pnpm inside `desk/`. Tests run on Node 22.5 or newer (`node:sqlite`). CI (`.github/workflows/test.yml`) sets up Node 22 and installs `desk/` before the gate, so the desk tests run there. Locally, without `desk/node_modules`, `desk-test.sh` skips with a one-line notice so a fresh worktree's gate can pass.

## Cards

| Kind | What the agent asks |
| --- | --- |
| `plan_draft` | approve or change a plan |
| `judge_label` | label a judged output |
| `trace_note` | note on a trace |
| `kit_change` | approve a change to the kit itself |

Agents never post an issue draft for review: the person decides plans and decisions, not issues. An agent writes and checks the issue itself and asks only the decision it needs. Tables in card text show cell spacing, a line under each row and a header band; a wide table scrolls inside itself.

`body_md` and answer notes are Markdown, a safe subset (`src/markdown-core.js`): headings `#` to `####`, horizontal rules, block quotes, nested and task lists, tables, fenced code blocks, bold, italic, strikethrough, inline code, and `https` or `mailto` links. Raw HTML is shown as text. A fenced block gets a Copy button, and colors when tagged `json`, `bash`, `sh`, `shell`, `console`, `javascript`, `typescript`, `sql`, `diff` or `yaml`.

### Diagrams and code in a card

- **Steps the person takes** are a numbered list, never a drawing.
- **A flow** is a fenced block tagged `flow`: one short step per line, at most 7, read top to bottom. The card draws it as a component like the code block: its own surface, a bar with "Flujo" and the step count, and the steps as daisyUI vertical steps (numbered markers on one line), the first marked "Inicio" and the last "Fin". Keep each step to a few plain words, such as `Baúl: agregas la llave`.
- **A code block** is only for text the person copies or for code. It has its own surface, its language and a Copy button, and a long line scrolls inside the block; the card's text keeps its column width.
- `POST /api/cards` and `PATCH /api/cards/:id` answer `warnings` (and still save the card) when a code block holds a diagram drawn with box-drawing or arrow characters, or a flow has more than 7 steps. `test/diagrams.test.mjs` checks it.

A card is `open`, then `answered` after its first answer, then `closed`. A card can take several answers; a closed card takes none. While it is open and unanswered, the agent that created it can change it (see Editing a card).

## Option details

Any option, on the card or in an item, is a string or an object `{label, detail, pros, cons}`:

| Field | Limit | Shown as |
| --- | --- | --- |
| `label` | 200 chars on the card, 60 in an item | the choice; the answer names it |
| `detail` | 500 chars, optional | a line under the label: what the option does |
| `pros` | up to 5 lines of 160 chars | one line each, after a green plus |
| `cons` | up to 5 lines of 160 chars | one line each, after an amber minus |

A row (item) may also carry its own `pros`, `cons` (same limits) and `suggestion` (500 chars): they are drawn under the row's text with the same marks, then "Suggestion:" in bold. Use these instead of emoji in `body_md`.

Each option takes the full width of the card. The page writes no "Pros:" label; screen readers hear "Pro" or "Con" before each line. `GET /api/cards/:id` returns `options` as labels and the details in `option_details` (`{label: {detail, pros, cons}}`, or `null`), on the card and on each item. An edit that sends a row back as it was read keeps its `option_details`; new `options` on the card replace the card's details.

## API

Routes are JSON in and out, except the image routes below (image bytes, or an SVG) and the prototype upload (raw bytes in). Errors are `{"error": "..."}`. Every route except health needs `Authorization: Bearer <token>`.

| Route | What it does |
| --- | --- |
| `GET /api/health` | whether the desk is up, no auth (see Before you call the desk) |
| `POST /api/cards` | create a card: `kind`, `title` (200 chars), `body_md` (64 KiB), `options` (10 strings or option objects, see Option details), `items` and `items_required` (see Items), `links` (https URLs), `lap_id`, `callback_url` (https), `origin`, `trace_id`, `observation_id`, `model`, `requested_from`, `author`, `conversation_id`, `conversation_title`, `blocking`, `irreversible`, `replaces` (see below), `tags` (see below) |
| `GET /api/cards?status=&kind=&conversation_id=&limit=` | list, newest first; `conversation_id` returns one conversation's cards |
| `GET /api/cards/:id` | one card with its answers, oldest first, its `version` and its earlier `versions` |
| `GET /api/cards/:id/wait?after=&timeout=` | long poll for an answer (see Getting the answer) |
| `GET /api/answers/unread` | answers no agent has read yet, oldest first (see Answers nobody read) |
| `PATCH /api/cards/:id` | the creating agent edits the card (see Editing a card). Or `{"keep_as_example": true}`: keep the card's images past 90 days, admin and superadmin people only |
| `POST /api/cards/:id/answers` | append an answer: `choice` (one of the options), `choices` (`{item_id: option}`, see Items), `note`, `image_notes` (`{image_id: note}`, see Notes on images), `marks` (see Images and marks), `version` (the card version that was read, see Editing a card) |
| `POST /api/cards/:id/close` | close a card |
| `POST /api/cards/:id/images` | attach an image: the raw bytes as the body, the type as `Content-Type`; `?item=<item id>` puts it in that row's section. Returns the image with `id`, `item_id`, `width`, `height`, `bytes` and `path` |
| `PATCH /api/cards/:id/images/:image_id` | `{"item_id": "<item id>"}` moves an image into a row's section, `null` back to the whole card. The creating agent, or a person whose role creates that kind of card; refused on a closed card |
| `PUT /api/cards/:id/images/:image_id` | Raw bytes with `Content-Type` (same checks as an upload) replace the image: the new one gets a new id and keeps the old one's place and row, and the old bytes are deleted. Same callers as `PATCH`; 409 once the card has an answer |
| `DELETE /api/cards/:id/images/:image_id` | Deletes the image and its bytes (204), freeing a place in the 20 a card holds. Same callers and the same 409 as `PUT` |
| `GET /api/cards/:id/images/:image_id` | the image bytes; `?download=1` sends them as a file |
| `GET /api/cards/:id/answers/:answer_id/images/:n` | an image attached to an answer; `?download=1` as above (see Images on answers) |
| `GET /api/answers/:id/marked/:image_id.svg` | the image with that answer's marks drawn on top, for builders |
| `PUT /api/cards/:id/prototype/<path>` | add or replace one file of the card's prototype (see Prototypes) |
| `DELETE /api/cards/:id/prototype` | remove the card's prototype |
| `POST /api/laps` | start a lap: `name` |
| `GET /api/me/pending` | MCP sign-in tokens only: the open cards the signed-in person may answer (see Answer from a chat) |
| `POST /api/cards/:id/drafts` | MCP sign-in tokens only: draft an answer, `choice` and/or `note`; returns `confirm_url` (see Answer from a chat) |

Optional fields of a new card say who asked and where its answer goes. `GET /api/cards` and `GET /api/cards/:id` return them; a bad value is a 400.

Three of them carry the answer back, and an agent's card without one is still saved but answers `warnings` naming it (on create, and again on each edit, since they are set only when the card is created):

| Field | Why it matters when missing |
| --- | --- |
| `trace_id` | the answer cannot be scored on the trace of the session that asked (see Langfuse score) |
| `requested_from` | the person cannot see where the request was made, and the answer cannot be followed back to the conversation that asked |
| `lap_id` | the card belongs to no lap (`POST /api/laps`), so its answer is not counted with the run of work it came from |


| Field | Rule | What it is for |
| --- | --- | --- |
| `origin` | string, at most 200 characters, not read by the desk | the asking agent's session id, sent back in the notice |
| `trace_id` | 32 lowercase hex characters | the trace the answer is scored on (see Langfuse score) |
| `observation_id` | 16 lowercase hex characters | one observation of that trace |
| `model` | string, at most 100 characters | the model id that asked, for example `claude-opus-5-5` |
| `requested_from` | string, at most 500 characters | where the request was made: an https URL, such as a chat thread link, or plain text |
| `author` | string, at most 120 characters | what the agent calls itself, for example `Codex`. Kept as `author_note`, for display only. The card's `author` is set by the desk: the token's name, then ` · <model>` when `model` is sent (`planner · claude-opus-5-5`), so one token reads the same on every card. A person's card has no `author` and shows who created it. The card header reads `<author> pregunta desde <requested_from>: <conversation_title>` |
| `conversation_id` | string, at most 200 characters | the conversation the card came from (a chat thread, a coding session): a stable key the agent reuses for every card of it, such as the thread link. The page groups cards by it |
| `conversation_title` | string, at most 200 characters | that conversation's title, shown as the group heading |
| `blocking` | `true` or `false` (default) | the asking agent cannot go on until the card is answered. Waiting on the card (`/wait`, `desk-wait.sh`, `wait_for_answer`) sets it too. Slack gets blocking cards (see Slack) |
| `irreversible` | `true` or `false` (default) | the decision cannot be undone. Slack shows such a card only as a link to the desk |
| `replaces` | a card id | this card is a newer proposal on the same topic. The earlier card is closed with `replaced_by` set to this card, and each page links the other. The agent may name only a card it may close (its own); a person needs the close permission for the card's kind. 400 when no such card, 403 otherwise. Cards carry `replaces` and `replaced_by` in every response |
| `tags` | up to 5 labels of 24 characters | the part of the product the card is about (`API`, `Console`), shown on the card and offered as filters; see Tag rules under The app. A card is never refused over a tag's wording: a tag that breaks a rule, or that is the card's author, agent or kind, is left out, a tag the desk does not know yet is kept, and the create answer names both in `warnings`. Read `GET /api/tags` first (`codemode.tags_list()`): `{rules, suggested, used: [{tag, cards}]}`. A repeat in another letter case is dropped. A card created with `replaces` and no tags keeps the tags of the card it replaces. The person adds or removes tags in the app and picks each tag's colour in Ajustes; the app does not filter by author |

Under the title, a card page says in one sentence who asks (`author`, else the token's name) and from where, with `conversation_title` once and linked (to `requested_from` when it is https, else to the conversation's page); a part that repeats another is left out. Below it: what answer the card needs, `irreversible` and `blocking` chips, a Closed chip once it is closed, and how long ago it was asked (the exact time on hover). "Details" holds the rest: model, the raw `author` and `requested_from`, token name, `origin`, local and UTC time, version. Each card of the list shows `author`, `model` and `requested_from` in one line (an https URL as its host). These are what the creator says; `created_by` is the token's name. The notice carries them too. Open cards that share a `conversation_id` are listed together under its title, newest conversation first, before the cards grouped by kind; `/?conversation=<id>` lists every card of one conversation, answered and closed ones too, and the card page links to it (in its sentence, or under Details).

## Card state

Right under the header, a card page says what it asks of the reader now, worked out from the stored answers on every load, never from an agent closing the card:

| State | When | Line |
| --- | --- | --- |
| Your turn | the newest answer leaves rows unanswered, or nobody answered yet | `Your turn: N of M left.`, or `Your turn to answer.` for a card with one choice |
| Sent | the newest answer covers every row | `Sent. Nothing to do.` and whether the agent has read it |
| Replaced | the card was closed by a newer card's `replaces` | a link to the newer card |
| Closed | closed any other way | `Closed. Nothing to do.` |
| Read only | a kind that asks nothing (`trace_note`) | `Read only. Nothing to answer.` |

**One press.** A card with one question, one to three options, no images, no prototype and nothing marked irreversible shows its options as small buttons inside its row in the list, on the row's grid. A press waits five seconds with «Deshacer» before it posts the usual `POST /app/api/cards/:id/answer`; closing the page sends it at once. Two or more alike one-press cards (same kind, title, author and options) get a bar above the inbox that answers them all. Each card is still answered on its own, so the agent reads one answer per card. A card marked `irreversible`, one with images or a prototype, and one with more than one question still has to be opened.

**One question, its text beside it.** A card with a single question whose row has no text of its own (a card sent without items, whose one question the desk builds from its title and options) shows the card's text on that question's step.

**Postponed footer.** Postponed cards sit folded in a footer at the bottom of Pendientes («Pospuestas» and its count). Pressing it opens them over the list; a press outside or Escape folds it again. Each row has a bring-back icon on the right. Empty lists show a centred message with the section's icon.

**Notices.** A `trace_note` with one question, at most three options, no images and no prototype is a notice: it shows under Avisos (a bell in the rail; under «Más» on the phone) and never in Pendientes. One with no options asks nothing and takes «Visto», sent as a note so an agent never reads it as an approval; one with options takes one press. Both wait the same five seconds with «Deshacer».

**Rows chosen together.** Every row of Pendientes and Avisos has a checkbox inside the row, and the bar above the list has «Todos». Rows chosen that share the same one-press answers are answered together with those buttons; rows that do not share them show «Contestar juntas» disabled, with the reason in its tooltip. In Pendientes the rows chosen can also be put off until tomorrow.

**Postponed.** A person can put a card off until a day: the app's "Posponer" (Mañana, Mañana +1, Mañana +2: one, two or three days ahead; the API takes any day up to a year away) sends `POST /app/api/cards/:id/postpone` with `{"until": "YYYY-MM-DD"}`, and `{"until": null}` brings it back early. The card leaves that person's Pendientes and its count, waits under "Pospuestas" with its day, and comes back by itself on that day in the desk's time zone (`DESK_TIMEZONE`). It is that person's alone: someone else still sees the card. Rows are append-only (migration `0023`, the newest row per card and person wins). A postponement is not an answer and changes nothing for the agent: `GET /api/cards/:id` lists the ones in force as `postponed: [{until, at, by}]`, `/api/me/pending` leaves the person's postponed cards out, and an agent token cannot set one. `test/postpone.test.mjs` checks it.

A card that replaced an earlier one says it is the newest proposal and links that card. Earlier answers and versions sit in one folded History after the form, so the questions come first.

## Items: one choice per row

A card with `items` asks a decision for each row, such as an owner for each of 12 issues, and takes one Send. It may also have `options`, a choice for the whole card.

```json
{"kind": "plan_draft", "title": "Who takes each issue?", "items_required": true,
 "items": [{"id": "issue-101", "label": "#101 Fix the login redirect", "options": ["claude", "codex"]}]}
```

| Field | Rule |
| --- | --- |
| `items` | at most 50 objects with `id`, `label`, `options` and optionally `body_md` and `final` (`true` for the row that is the decision itself; see Long cards) |
| `id` | 1 to 64 characters of `a-z`, `0-9`, `_` or `-`; unique in the card |
| `label` | one line of plain text, at most 200 characters; Markdown and HTML show as typed |
| `options` | 2 to 8 different strings of one line, at most 60 characters each |
| `body_md` | optional: the row's own text in Markdown, at most 8 KiB, 64 KiB for all rows. A card with it shows each row as a section: heading, text, images, choice, note |
| `items_required` | `true`: every row needs a choice, unless the answer carries a note (on the card or on a row) saying why a row is left open. Default `false`. Needs `items` |

Anything else is a 400 that names the field. `GET /api/cards` and `GET /api/cards/:id` return `items` and `items_required` (`[]` and `false` without them).

**The answer** carries `choices`, `{item_id: option}`, with only the rows that were chosen (`{}` when none), and `item_notes`, `{item_id: note}`, with the rows the person wrote a note on (trimmed, at most 4 KiB each; blank ones are dropped). Both are in `answers[]` of `GET /api/cards/:id` and of the wait route, and in the callback body; the Langfuse comment lists the choices, then one `item_id: note` line per row note, then the note. An unknown id, an option the row does not have, or an empty row on an `items_required` card with no note is a 400 that names the rows, and nothing is saved. The page never blocks the send in the browser. A row note alone is an answer.

**Notes on images.** Under every image of a card the person can open "Add a note on this image" and write what is wrong with that capture, without placing a mark. The answer carries `image_notes`, `{image_id: note}`, for the images that got a note (trimmed, at most 4 KiB each; blank ones dropped; an id that is not an image of the card is a 400). It is in `answers[]` of `GET /api/cards/:id`, of the wait route and of the callback body, and in the Langfuse comment as `image <first 8 characters of the id>: note` lines after the row notes. The note fields are part of the answer form, so a note is sent when the person leaves its field and comes back filled on any device. A note on an image alone is an answer. A mark or a non-blank note on an image answers that image's row (an image that names no row belongs to the only row): the row stops asking in the app and in the inbox count, and `GET /api/cards/:id` (and the wait route) lists it in the answer's `annotated_items`. A row there with no entry in `choices` is feedback with no option chosen, never an approval; "approve everything recommended" in the app skips it. The answered card lists them as "Note on image N", numbered like the images. For a point on the image, use marks.

**Long cards, section by section.** Every row is a section: its heading, its text (`body_md`), its images (uploaded with `?item=`, or moved with `PATCH /api/cards/:id/images/:image_id`), its options and a note field. Nothing is sent by a change. Each section ends in its own button ("Send this section"), which sends that section alone: every other field goes as it was last sent, the marks drawn on its images go with it, and pictures wait for "Send all" (`static/attach.js` keeps what was last sent, read from the page at load; after a send with marks, the unsent choices and notes of the other sections are kept). "Send all", always visible at the foot of the card (fixed to the bottom of the reading panel, 3rem tall), sends everything on screen, the card's note, pictures, marks and prototype notes included, and opens the next card of the inbox. A changed section shows "Not sent" and its button turns solid until it is sent; leaving the page with something not sent asks first. Each section is numbered in a circle that turns into a check once the section is sent; a sent section shows "Sent", and the line under the form says when the answer was last sent and names the rows still open. To correct a section, change it and send it again: every send is a new answer. `items_required` does not hold back a section; the open rows are named instead. Without the script "Send all" is a plain form post, and a gap on an `items_required` card is still a 400.

**The final decision is marked.** A row with `final: true`, and every row of an `irreversible` card, has the same button as any section, solid and labelled "Send decision".

**One person, one current answer.** Answers stay append-only, so each send is a new answer and the agent gets a notice and a wake for each. A person's last answer on a card is their whole current answer and replaces their earlier ones; an agent reads the last one (or waits again with `after=<answer id>` for a correction). Marks and attached images belong to the answer they came with, so they add up across answers. The card page shows one entry per person, their last answer, with how many times it was corrected. Progress saved by the earlier "Save and continue" flow (`answer_progress`) still fills the form until the person's next send clears it.

**Shape of a long card.** Put the shared context in the card `body_md` and each decision's text in its row's `body_md`. The card `body_md` is the summary the person reads first: a create or an edit is refused (400) when the card has two or more rows and the card `body_md` is longer than 1,500 characters. An edit is checked only when it gives `body_md` or `items`. Saved progress is keyed by row id and option, so an edit that moves the texts into the rows keeps what the person already saved, as long as the row ids and options stay the same.

On the page each row is a group of radio buttons, so it works without JavaScript (the section save is a plain form post too). A picked row can be changed but not unpicked. An answered card and History list each row with its choice. A card with items is not answered from Slack, and a chat draft carries no `choices` (see Answer from a chat).

## Editing a card

The agent that created a card changes it in place, instead of closing it and posting a new one. The link stays the same and earlier versions are kept.

```bash
curl -sS -X PATCH "$DESK_URL/api/cards/<card_id>" \
  -H "Authorization: Bearer $DESK_TOKEN" -H 'Content-Type: application/json' \
  -d '{"options": ["ship", "wait"], "note": "Dropped the third option"}'
```

| Field | Rule |
| --- | --- |
| `title`, `body_md`, `options`, `links`, `items`, `items_required` | the same limits as on create. Each one given replaces the stored value (`[]` or `""` empties it); at least one must differ. Emptying `items` also turns `items_required` off |
| `note` | required: what changed, at most 300 characters |

The response is the card with its new `version`, one higher than before. A new card is version 1.

| Refused with | When |
| --- | --- |
| 400 | no `note`, nothing changes, or a field breaks its limit |
| 403 | another agent, or a person |
| 409 | the card is closed |
| 409 `answered: post a new card` | the card has an answer: an edit never changes what was answered |

**What the reader sees.** An edited card shows `Edited · v<N> · <note>` and a link to its Timeline: one list, oldest first, of the card's creation, every edit with its note, and every answer, a corrected answer included (marked `corrected n×` and, on an edited card, the version it answered). `GET /cards/:id?v=<n>` shows one of them, read-only. `GET /api/cards/:id` lists them as `versions`: each entry is a replaced version with the `note` and `edited_at` of the edit that replaced it. Images and prototype files are not versioned.

**Answers are tied to a version.** The page form and `POST /api/cards/:id/answers` carry `version`, the one that was read; without it the desk assumes 1. When the card has moved on, nothing is saved: the API returns 409 with the current `version`, and the page shows the card as it is now with the typed note still in the form (marks drawn on images and attached images are not kept). A saved answer records `card_version`.

## The pages

People use the app (see The app). The Worker serves a few plain pages beside it: sign-in and sign-out, the consent page of an agent's sign-in, the Slack link and how to connect an agent. They are daisyUI (`/static/daisyui.css`) with no script but the light/dark mode (`/static/app-mode.js`).

The addresses of the old server-rendered desk open the app:

| Address | Opens |
| --- | --- |
| `GET /` (with any query), `GET /next` | `/app` |
| `GET /settings`, `/preferences`, `/connections` | `/app#/ajustes` |
| `GET /cards/:id`, `GET /drafts/:id` | `/app#/c/<card id>`; a card of another desk the person may use switches the app to that desk first |

| Route | What it does |
| --- | --- |
| `GET /cards/:id/images/:image_id` | the image bytes, for a signed-in reader of the card; `?download=1` sends them as a file |
| `GET /cards/:id/answers/:answer_id/images/:n` | the same for an image attached to an answer |
| `GET /manifest.webmanifest`, `GET /icons/icon-180.png`, `GET /icons/icon-512.png` | the home screen manifest and icon, no auth |
| `GET /login`, `GET /auth/callback`, `POST /logout` | sign-in and sign-out; `/login?next=<path>` returns to that desk path after sign-in (a path on the desk only) |
| `GET /oauth/authorize`, `POST /oauth/authorize` | the consent page of MCP sign-in (see Sign in from a chat app) |
| `GET /connect` | how to connect an agent, no sign-in (see MCP) |
| `GET /signed-out` | the signed-out page, no session needed; where the issuer sends the browser back after sign-out |

- Forms carry a token that is an HMAC of the session id and its purpose (`logout` for sign-out). A wrong token, or an `Origin` header that is missing or not the desk's own, gets 403.
- Every HTML response sets `Content-Security-Policy` (`default-src 'self'`, `script-src 'self'` so no inline script and no `eval`, `img-src 'self'`, styles only from the desk and the inline CSS allowed by hash, `frame-ancestors 'none'`), `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin` (with `no-referrer` Chrome sends `Origin: null` on a plain form POST, which the form check refuses) and `Cache-Control: no-store`.

The project's name and logo come from Ajustes › Proyecto, else from three optional `vars`: `DESK_PROJECT_NAME` (at most 60 characters), `DESK_PROJECT_LOGO` and `DESK_FAVICON` (both `https://` image addresses). They are deployment settings, so a project's name never sits in this code. When a desk has a logo, the desk switcher at the top of the rail shows it in place of the desk's coloured initial.

`DESK_TAG_SUGGESTIONS` (optional) is the suggested tags of a desk nobody has set them for in Ajustes: comma-separated, such as `API, Console, Operator`.

`DESK_THEME_ICONS` (optional) gives the desk an icon per theme: a JSON object from a preset id (`forest`, `ocean`, `grape`, `graphite`, `midnight`) to an `https://` PNG, or to `{url, hue}` with the OKLCH hue the image stands for. A desk on a preset uses that preset's image; on a slider colour, the image with the nearest hue. It replaces the browser tab icon and the switcher logo, follows a theme change in Ajustes at once, and the main desk's one is the installed app's icon (ahead of `APP_ICON_URL`, at most 1 MiB).

### Language and time zone

| Var | Value |
| --- | --- |
| `DESK_LANG` | `en` (default) or `es`: the language of the pages and the Slack messages. A new language is a module with the keys of `src/copy.js`, added in `src/lang.js` |
| `DESK_TIMEZONE` | the IANA zone of the exact times the desk writes, for example `America/Mexico_City`; `UTC` when unset or unknown |

### On a phone

The desk installs on a home screen (Safari: Share, Add to Home Screen) and opens without browser chrome.

| Var | What it sets | Empty |
| --- | --- | --- |
| `APP_NAME` | the name in the manifest | `Review desk` |
| `APP_SHORT_NAME` | the label under the icon | `APP_NAME` |
| `APP_ICON_URL` | an https URL of a square PNG, 512 px or larger, at most 1 MB; the Worker serves it for every size | the built-in icon |

Sign-in lasts 8 hours; the cookie has a `Max-Age`, so closing the app does not end it. An installed app keeps its own cookies, apart from Safari's.

### Sign-in

Authorization-code flow with PKCE (S256) and a nonce. `GET /login` reads the issuer's `${OIDC_ISSUER}/.well-known/openid-configuration` (cached 10 minutes), keeps the state, nonce and PKCE verifier in a signed cookie that lives 10 minutes, and redirects. `GET /auth/callback` checks the state, exchanges the code at the token endpoint with `client_secret_post`, verifies the ID token the way the API does, checks the nonce, then sets the session cookie.

The session cookie is `HttpOnly; Secure; SameSite=Lax` for 8 hours. It holds the id (email, else `sub`), the role, an expiry and the issuer's raw ID token (about 1.3 KB of cookie with an ES256 token), signed with `SESSION_SECRET`. There is no session table, so a role change at the issuer shows up at the next sign-in, and a session cannot be revoked before it expires except by changing `SESSION_SECRET`, which signs everyone out.

`POST /logout` clears the session cookie. When the issuer's discovery document has an `end_session_endpoint` and the session holds an ID token, it then answers `303` to that endpoint with `id_token_hint`, `client_id`, `post_logout_redirect_uri=https://<desk host>/signed-out` and a `state`, so the issuer ends its own session too and the next "Sign in" asks for credentials again (OpenID Connect RP-initiated logout). Without the endpoint, or for a session from before the token was kept, it shows the signed-out page and the issuer session stays alive.

The `/api` routes still take only bearer tokens; the cookie does nothing there.

## The app

`/app` is the desk rebuilt as a small client app (Svelte 5 with Tailwind 4 and daisyUI 5, built with Vite from `app/`; the colours are the desk theme in `src/desk-theme.js`), served by the same Worker; the old addresses open it (see The pages). It signs in with the same session and reads and answers the same cards.

- **Side bar:** a 4.5rem icon rail (3.15rem square links, 1.35rem icons), always the same width: Board, Pendientes, Borradores and Historial in one division, then Ajustes and the account `dropdown` (role, sign out) at the bottom. Each icon is a square button with a daisyUI `tooltip` and an accessible name (the desk switcher has the name only: its coloured initial names the desk); Pendientes carries a small dot at its icon's corner, with no number (its tooltip and label say how many). A tooltip hides once its icon is clicked, until the pointer leaves. The account menu opens to the right of the rail, so nothing in it is clipped. On a phone it is a daisyUI `dock`: Bandeja, Board, Borradores and Más. `test/app-rail.test.mjs` checks the rail.
- **Mode:** Sistema, Claro or Oscuro in Ajustes › Apariencia, kept on the device (localStorage `desk-theme`, which the other pages read too). `static/app-mode.js` runs before the stylesheet and sets `<html data-theme>`; every dark rule in `app.css` keys on it, and Sistema follows the device as it changes.
- **Popovers and dialogs:** their own surface (`.popover`, `--popover`): white with a stronger edge and shadow in light, a step lighter than a card in dark; menu items in them are 2.5rem tall with room around them.
- **Contrast and sizes:** a field's or a plain button's edge (`--control-line`, base-content at 58% in base-100) keeps 3:1 or more on its surface, and Ajustes' cards sit on their own surface (`--pane`) apart from the page, in every preset, light and dark; `test/app-contrast.test.mjs` measures both. Buttons and fields in Ajustes share daisyUI's default size (2.5rem); `btn-lg` is kept for the card's bottom bar. A tag shows in one spelling across the app (the one most cards use), so `Mesa` and `mesa` are one tag in the filters, on cards and in Ajustes; a tag typed on a card takes that spelling.
- **Agentes:** what each agent is building, by sub-navigation as in Supabase: Ahora, Agentes (one block per agent), a task's Resumen (state, delivery steps, timeline, actions) and Traza (a summary, opened in Langfuse), Ambientes, Cola y backlog, Entregado, and Etapas (the Board). States are A2A task states. It replaces the Board in the rail; `#/board` still opens the Board. Live: Ahora's three card lists, read from `GET /app/api/agents/now` (`src/agents-now.js`): open cards of a kind the person answers with no answer yet, answers no agent has read (the rows of `GET /api/answers/unread`), and open agent cards with no `trace_id` or `requested_from`; each links to its card, and to `<LANGFUSE_BASE_URL>/trace/<trace_id>` when the card has a trace and that variable is an https address. Ambientes (`/app/api/environments`) and Etapas (`/app/api/board`) are live too. Still sample, each under a «Datos de muestra» notice: Ahora's since-last-visit numbers, Agentes, the task pages, the «En curso» list, Cola y backlog and Entregado (`app/src/lib/agents-sample.js`). Its code and styles load on first open (`static/app-agents.js`, `static/app-agents.css`, served by the Worker; a deployment's Text rule must cover both).
- **Board:** the tickets by pipeline stage, one column per stage of `DESK_BOARD_STAGES` (hand-built with daisyUI). Each column shows 25 tickets, scrolls on its own and loads the next 25 near its end; on a phone the columns scroll sideways and snap one to a screen. Its code and styles load on first open (`static/app-board.js`, `static/app-board.css`, both served by the Worker, so a deployment's Text rule must cover both). If they fail to load, the screen says so. A press on a ticket opens it on GitHub in a new tab.
- **Headers:** every screen's header (the list, Board, Ajustes and the card) has the same top padding, first-row height and title size (`--head-pad`, `--head-row`, `--head-title` in `app.css`). On a desktop, neighbouring persistent bands line up: the list's head (title, lede, filters) and the open card's head share one height, set by `lib/align.js` to the taller of the two, with their last rows on the bottom edge; the Pospuestas footer and the card's action bar share `--foot-h`; the rail's first and last buttons sit on those bands' centre lines.
- **Comment on selected text** (`app/src/SelectComment.svelte`): selecting part of a card's text, its one-line form in the header or a question's text offers "Agregar comentario" under the selection. The form shows the quoted text (up to 300 characters) and a field; saving adds `> «text»` and the comment under it to the note of that question, or to the card's note for the text of a card with several questions, and it is sent with the answer. A closed card offers nothing. The agent guide tells agents how to read the quote. The text of a card is never edited by the person: a change is asked for with a comment (#951).
- **Toolbar of a comment** (`app/src/MdToolbar.svelte`, `app/src/lib/md-tools.js`): the comment is Markdown, and a short toolbar writes it around the selection: bold, italic, heading, list, task list, table, link (Ctrl or Cmd with B, I, K for bold, italic, link). A tool pressed again on its own mark takes it off, and only its own: italic on a bold word gives bold italic. Spaces and line breaks at the edges of a selection are left out, and a selection of only those changes nothing. A cursor that touches a word takes the word. Bold and italic take whole words, mark each line of a selection on its own, and on part of a marked run close the mark before it and open it again after. Heading, list and task list mark every line the selection touches, not the line it ends at the start of, and leave blank lines alone. A table goes after the line the selection ends in. A selection that cuts through a mark or a link, or a press that would leave an asterisk the renderer does not draw, changes nothing. The bar has no tool for code: a person types backticks by hand, the renderer draws them, and no tool changes a fenced block (a press inside one, or on one with its fences, changes nothing). `test/md-toolbar.test.mjs` holds the table of selection cases, one row per selection and one column per tool. The last button shows the comment formatted in the field's place, drawn by the server's renderer (`src/markdown-core.js`, which imports nothing; `src/markdown.js` adds the desk's language and the code highlighter, the app its own labels and no highlighter). No button is disabled.
- **Screen changes:** a screen swaps at once, and the image viewer opens and closes at once: the desk uses no View Transitions. The device frame of a prototype still animates between sizes.
- **Tokens for hand-made parts** (`app/src/app.css`): `--panel` (a surface between the pane and the shell), `--viewer`, `--viewer-panel`, `--viewer-line`, `--viewer-text`, `--viewer-muted` (the image viewer, dark in both themes) and the corner radii `--r-sm`, `--r-md`, `--r-lg`, `--r-pill`. A new rule uses these, not a literal colour or radius.
- **Filters:** one line: Todos, Revisión, the most used tag (or the tags picked), and "Etiquetas", a menu with "Con etiqueta" (any tag), "Sin etiqueta" (no tag) and every tag as a checkbox. Tags combine: each tag picked narrows the list to the cards that carry all of them. Tags compare without regard to case, so `Api` and `API` are one filter. The author is not a tag.
- **Tag rules** (`src/tag-rules.js`, one file for the server and the app): tags are free, within rules. A tag names the part of the product or the project the card is about (`API`, `Console`, `Operator`), never the agent, the model, a person, the kind of card, a status, a date or an issue number; one to three words, 2 to 24 characters, letters, digits, spaces and `. & + / -`; a tag the desk already has is stored in the desk's spelling. Each desk keeps suggested tags (Ajustes › Etiquetas, else the `DESK_TAG_SUGGESTIONS` var): a start, not a limit. They are offered first when a card is tagged.
- **Components:** daisyUI wherever it has one. Every class `app/src/app.css` styles is listed in `app/handmade.json`, as a daisyUI component it adjusts or a hand-made piece with the reason; `test/app-handmade.test.mjs` fails on any other.
- **Pendientes:** the live cards the person can answer, newest first, each with how many rows are left (`Te faltan N de M`), how many decisions are saved in the browser and not sent, and how many earlier rounds it replaces. A card whose rows are all sent leaves Pendientes, and so does one whose last answer is only a note for the whole card.
- **Historial:** every card that waits for nothing (answered in full, read, or closed), newest first, 30 a page with "Cargar más", searchable by title. A replaced round is not a row of its own: it is read inside the round that replaced it.
- **Borradores:** plan cards (`plan_draft`) the person answered in full that are still open, until their agent turns them into tickets and closes them. A draft with a newer plan from the same place (`requested_from`) is listed under "Parecen reemplazados": the person confirms, and the older card closes and points at the newer one. Nothing closes by itself.
- **Card header:** one bar of controls across the pane (where the card came from, the cards before and after it, postpone as an icon, close), then, at the text's width, the title with the card's description (its context, when that is one short plain paragraph; longer or formatted context stays in the body), the tags and the steps.
- **Tag control:** "Etiquetas" in the header opens one menu: a field that filters the desk's tags, a press or Enter to put a tag on the card or take it off, "Crear" for a name no tag has, and a dot on each row that changes that tag's colour. A rule is shown only when a typed tag breaks it.
- **Note and images:** one bordered field holds the note, the attached thumbnails (each with its remove button) and the attach button with the count and the drop hint. It is the same block on a question and on the send step.
- **Card:** only a card with more than three questions opens on a summary: how many decisions are left, the shared context, and each question with its current or recommended choice and whether it holds images or the prototype (never the prototype itself), and "Aprobar todo lo recomendado", which takes the first option of each unanswered row (agents list the recommended one first). A card with two or three questions opens on its first unanswered question, with the shared context folded above the question (open on the first one). A card with one question is one screen: the context, the question, the images to attach and "Enviar decisión". Otherwise one question per screen; its text, images and prototype, then the options; choices and notes are kept in the browser. "Empezar", "Siguiente" and "Atrás" walk the questions that were unanswered when the card was opened, not all of them (every question when none was left); the step bar still reaches any question. The last step lists every decision with "Cambiar" and the only send button, "Enviar decisiones (N)", which sends them as one answer; a toast confirms the send, and a send with nothing to send says what is missing instead of a disabled button. On a desk screen a close button sits at the far top right of the card (the pane's corner when it is wide); a phone keeps the back arrow. The content is one centred column.
- **Attached images:** an image dropped anywhere on an open card, at any step, or pasted, is attached to the answer and opens full screen in an editor like the image viewer: a click marks a point, a drag a box, each with a note, plus a note for the whole image. The marks are the person's drawing on their own image, so they are drawn into the copy that is sent (numbered shapes on the picture, the notes listed under it; `app/src/lib/flatten.js`): the answer an agent reads is unchanged, an attached image. An attached image opens again from its thumbnail until the answer is sent.
- **Images:** open in a lightbox with its own address, `#/c/<card>/img/<image>`, so the browser's Back closes it. A click zooms in to twice the size and out again. The viewer's top bar holds icon buttons: the size switch, marking (a crosshair) and the note on the whole image (a speech bubble, filled when there is a note). Marking turns on from its button: then a click places a point and a drag draws a box, each with a note. Two consecutive images of one question, one phone-shaped and one wider, count as the same screen and show one at a time behind a switch, "Computadora" or "Teléfono", in the card and in the viewer. An image has no device frame: it has a thin frame of its own with a strip that names the kind of capture by its shape (Computadora, Teléfono, Recorte), its description and its size in pixels. The instructions are one subtle line under the image; there is no bar under it. Only a prototype sits in the device frame (the "Device frames" page of the design file, 6 px thick), and the same switch changes it between a window and a phone 390 px wide; the frame animates to the new size. The lightbox is a native `<dialog>` opened with `showModal()` (daisyUI's `modal`), so it covers the whole window above the rail and the sticky headers; Esc closes the open note first, then the image. A capture more than 1.5 times taller than wide shows up to 40rem wide at its own height and scrolls inside the lightbox: marks stay on the image, a box dragged near the edge scrolls along, and on a phone a vertical swipe scrolls while a tap still places a point. "Ver en grande" lifts the prototype into the same top layer without reloading it. Anything saved and not sent (a choice, a note, a mark or image note) keeps the card in Pendientes with "N cosas guardadas sin enviar" on its row, and the card shows a notice with "Revisar y enviar" on every step but the send step; the image viewer's "Listo" only closes it.
- **List width:** on a desk screen the border between the list and the card drags to resize the list (280 to 640 px; arrow keys move it, double-click resets it), kept in the browser.
- **List beside a card:** an open card sits beside the list it was picked from (Pendientes, Avisos, Borradores or Historial). A card opened by its address from any other screen (Agentes, the Board, Chat, Ajustes, Más, Perfil) sits beside Pendientes, and closing it returns there (`test/card-beside-list.test.mjs`, at 1440 and 390 px).
- **Scroll:** each list and each card keeps its scroll position while the app is open, so going back and forward returns to the same place. A fade above the card's bottom buttons hides the hard edge where text scrolls under them.
- **Phone:** `test/phone-overflow.test.mjs` opens the app's lists, Ajustes, the Board and every card at 320 and 390 px and fails on a sideways scroll, as it does for the pages.
- **Drafts:** kept in the browser per topic and question, so they survive moving between questions, a reload, and a new round of the same topic. A topic is a chain of cards joined by `replaces`.
- **New rounds:** the app reads the cards again every 30 seconds while visible. When the open card was replaced, it moves to the new round and says so. The list is read as summaries; an opened card is read whole, and stays whole until its version, state or answers change.

JSON, same-origin only (session cookie; `content-type: application/json`; a cross-site `Origin` or `Sec-Fetch-Site` is refused):

| Path | What it does |
| --- | --- |
| `GET /app/api/inbox` | `{cards}` as summaries (`full: false`: no `why_html`, row text, option details, images or prototype; read the card with `GET /app/api/cards/:id` when it is opened) with an `ETag`, so a request with `If-None-Match` gets a 304 when nothing changed: live cards the person can answer and the earlier rounds they replaced, each with `topic`, `round`, `state` (`your_turn`, `sent`, `read`, `replaced`, `closed`), `pending`, `items` (a card without rows is one row with id `_`), `why_html`, `links`, `irreversible`, `blocking`, `edits` (`[{version, note, at}]`: each earlier version and the agent's note on what changed), `drafts` (answers an agent drafted for this person, still to confirm: `[{id, by, choice, note, at, expires_at, stale}]`), `images` (`[{id, src, alt, width, height, created_at, item_id}]`), `prototype`, `answers` (each with `id`, `by`, `at`, `choices`, `notes`, `marks` not taken back, `image_notes`, `proto_notes`, `annotated` (the rows marked or noted on their images in that answer, also in a summary) and `attached` images as `[{n, src, url, content_type, bytes}]`) |
| `GET /app/api/history?q=&before=` | `{cards, next}`: History's page, newest first; `q` matches the title (literally), `before` is the previous page's `next` (a `created_at`), `null` on the last page. Replaced rounds come along so a card can show them |
| `POST /app/api/cards/:id/replaced` | `{by}`: the person confirms that the newer card `by` replaces this one; it closes with `replaced_by`. 400 when `by` is not newer, 409 when already closed |
| `PUT /app/api/cards/:id/tags` | `{tags}`: the person replaces the card's tags (same limits as `tags` on create); a tag that breaks a rule is refused (400) |
| `PUT /app/api/tag-suggestions` | `{tags}`: the desk's suggested tags, at most 30, each following the rules. `GET /app/api/me` returns them as `tag_suggestions` |
| `PUT /app/api/tag-colors` | `{tag, color}`: one tag's colour (`gray`, `blue`, `green`, `amber`, `purple`, `teal`, `pink`; never red, which is kept for errors), or `color: null` for grey again. `GET /app/api/me` returns them as `tag_colors` |
| `GET /app/api/me` | `{id, project, logo, role, logout_csrf, tag_colors, tag_suggestions, vault_url, agent}`: `agent` is true when the deployment binds a chat agent (below). The person's id, the project name and logo (Ajustes › Proyecto, else `DESK_PROJECT_NAME` / `DESK_PROJECT_LOGO`), the session's role, the token the sign-out form posts, and the deployment's secrets vault (`DESK_VAULT_URL`, https only, else `''`). Ajustes shows a Llaves link to it; the desk never reads or stores a secret |
| `GET /app/api/settings` | `{editable, project, theme, agents, connect_url, model_choices}`: everything Ajustes shows. `agents` lists one row per connected client |
| `PUT /app/api/settings/project` | `{name, logo, favicon}`: the project name (one line, ≤60), logo and tab icon (`https://` or empty). Stored in the desk's settings with history; overrides the environment values |
| `/app/api/settings/theme`, `/app/api/settings/models` | the same handlers as `/api/settings/theme` and `/api/settings/models`, under the app's session |
| `POST /app/api/agents/:id/revoke` | disconnects one connected agent |
| `/app/api/agent/<path>` | the Chat tab's calls, passed to the Worker bound as `AGENT` (a service binding) at `/api/<path>` with the signed-in person in `x-desk-person` (`{sub, role}`). Only `me`, `settings`, `conversations`, `conversations/:id` and `conversations/:id/messages` pass; writes must be same-origin JSON. Without the binding the routes answer 404 and the app shows no Chat tab. The desk stores nothing of the conversation; a reply streams back as the agent sends it |
| `GET /app/api/environments` | `{configured, repo, environments: [{branch, label, sha, at, url, next, waiting, page, has_more, prs: [{pr, title, url, author, at}]}], error?}`: Ambientes. Each branch of `DESK_ENVIRONMENTS` (a JSON list of `{branch, label}`, oldest stage first; default `develop`, `main`) that has a merged PR, read with the Board's access (Pull requests: read is enough; a refused GitHub App falls back to the token). `prs` are the PRs merged into the branch, 20 a page, newest first, each with its GitHub address. `waiting` lists the PR numbers merged after the newest PR of the next branch. With `?branch=<b>&page=<n>`: `{configured, repo, environment}`, that page. Kept 2 minutes per isolate. `error` is `no_access` or `unavailable`, `no_branch` for a branch not configured |
| `GET /app/api/agents/now` | `{waiting, unread, untraced, langfuse}`: Agentes › Ahora. Each row is `{card_id, title, kind, agent, from, created_at, trace}`, at most 50 per list. `waiting`: open cards of a kind this person answers, not trace notes, with no answer yet, oldest first. `unread`: answers no agent has read, as `GET /api/answers/unread`, plus `answer_id` and `answered_at`. `untraced`: open agent cards with no `trace_id` or `requested_from`, newest first, plus `missing`. `trace` is `<LANGFUSE_BASE_URL>/trace/<trace_id>` when the variable is an https address, else null; `langfuse` says whether it is |
| `GET /app/api/board` (also `GET /api/board` with an agent token) | `{configured, repo, columns: [{id, label, total, page, has_more, cards}], error?}`: the first page (25 tickets) of each stage of `DESK_BOARD_REPO` (`owner/name`). With `?stage=<id>&page=<n>`: `{configured, repo, column}`, that stage's page `n`. Stages come from `DESK_BOARD_STAGES`, a JSON list of `{id, title, query}` where `query` is a GitHub issue-search fragment added after `repo:<owner/name>` (bad entries are dropped; no list = open issues, open pull requests, issues closed in the last 14 days). One GitHub search per column page, kept 5 minutes per isolate and then asked again with its ETag (a 304 costs no rate limit). Read as the GitHub App in `DESK_BOARD_APP_ID` + `DESK_BOARD_APP_KEY` (its private key; an installation token for the repo's owner, kept until 5 minutes before it expires), else with the token in `DESK_BOARD_TOKEN`, or in the secret that `DESK_BOARD_TOKEN_SECRET` names. Read-only: nothing is stored. `error` is `no_access` when GitHub refuses the token, the app or a stage query (`detail` then carries GitHub's status, message, each reason it lists under `errors`, the permissions its `X-Accepted-GitHub-Permissions` header asks for and, read as the app, the permissions the installation token holds), `no_stage` for an unknown stage |
| `GET /app/api/cards/:id` | one card in the same shape, whole (`full: true`) |
| `POST /app/api/cards/:id/answer` | `{choices, notes, note?, marks?, image_notes?, proto_notes?, version}` for the rows sent now; `note` is the note for the whole card (cards with rows), and `marks`, `image_notes` and `proto_notes` take the shapes of `POST /api/cards/:id/answers`. To attach images (≤5, PNG, JPEG, WebP or GIF, ≤5 MB each) send `multipart/form-data` with that JSON in `data` and the files in `images`; such a form must carry this desk's `Origin`. Image notes are kept like row notes; marks, prototype notes and images belong to the answer they came with. The rows sent before are kept, and the result is stored as a new answer. 409 with `{card}` when the card changed |
| `POST /app/api/cards/:id/marks/withdraw` | `{answer_id, image_id, n}`: the person who placed a mark takes it back; it stays stored and stops showing. 403 for someone else's mark, 409 on a closed card |
| `GET /app/api/cards/:id/versions/:n` | `{version, title, why_html, items, links, at, note}`: an earlier version of the card, as the agent first asked it. 404 for a version it never had |
| `POST /app/api/drafts/:id/confirm`, `POST /app/api/drafts/:id/discard` | the person confirms an answer an agent drafted (it becomes their answer) or discards it; returns the card. 409 when already used, or with `{card}` when the card changed after the draft; 410 when it expired |

`static/app.js` and `static/app.css` are the build output and are committed, so a deploy needs no build step. After changing `app/src`, run `pnpm build` in `app/` and commit both files. `pnpm build:proto` builds a standalone copy with sample data into `app/dist-proto/`, for a card's prototype. The deploy config's `rules` must list `**/static/app.css` as Text.

## Images and marks

An agent attaches images to a card; a person marks points and boxes on them and writes a note on each mark; the agent that reads the answer knows where the problem is.

**Upload.** `POST /api/cards/:id/images` takes the raw bytes with `Content-Type: image/png`, `image/jpeg` or `image/webp`, from an agent or from a person whose role creates that kind of card (`roles.js`). The desk checks the bytes, not only the header: the signature and the PNG IHDR, JPEG start-of-frame or WebP VP8, VP8L or VP8X header must agree with the type, and they give the width and height. Limits: 5 MB (413), the three types (415, also when the header and the bytes disagree), 20 images per card (409), none on a closed card (409). The object goes to the R2 bucket bound as `IMAGES`, key `cards/<card_id>/<image_id>`; without the binding the route answers 503.

**Full size and download.** Each thumbnail on the card page opens the full image in a new tab at its natural size, where the browser's image viewer fits and zooms it; while Point or Box is picked, a tap places a mark instead. Each image also has Open full size and Download links. `?download=1` on any image route answers `Content-Disposition: attachment` with the name `<card-title-slug>-<n>.<ext>`.

**Serving.** The bytes are served only to a signed-in reader of the card: `GET /cards/:id/images/:image_id` for the page (session cookie) and `GET /api/cards/:id/images/:image_id` (bearer). Headers: `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`, `Content-Disposition: inline` (`attachment` with `?download=1`). `GET /api/cards/:id` lists a card's `images`.

**Marks.** An answer carries `marks`, a list of `{image_id, kind, x, y, w, h, note}`:

| Field | Rule |
| --- | --- |
| `image_id` | an image of this card |
| `kind` | `point` or `box` |
| `x`, `y` | fractions of the image width and height, 0 to 1; the top-left corner of a box |
| `w`, `h` | boxes only: above 0, with `x + w <= 1` and `y + h <= 1` |
| `note` | text, at most 1000 characters |

At most 50 marks per answer. The desk numbers them: `n` counts from 1 per image in the order sent. Marks are stored in `answer_marks` in the same batch as the answer, and the table refuses `UPDATE` and `DELETE` like `answers` does. One bad mark rejects the whole answer. The form sends the list as JSON in one hidden field named `marks`; with JavaScript off the field is empty and the answer saves without marks. An answer may be only marks.

**Annotating.** In the app a click on an image places a point and a drag draws a box, each with a note (see The app, Images). The marks go with the answer as `marks`; one bad mark rejects the whole answer.

**History.** Marks of earlier answers show on the image as faded numbered shapes, and as a list under each earlier answer. Once an answer is sent its marks are append-only. The person who placed a mark can still take it back (`POST /app/api/cards/:id/marks/withdraw`, their own marks only, not on a closed card). The mark row stays; a row in `withdrawn_marks` (append-only, with who and when) hides it from the app, the API and the marked SVG. A notice already sent is not recalled.

**For builders.** The notice (below) carries `marks` and, per image that has marks, `images: [{image_id, svg_path}]`. `GET <svg_path>` with a bearer token returns an SVG of the image's size with the image embedded and the marks drawn on it (a circle and the number for a point, a rectangle and the number for a box); the notes are in one `<desc>` element, one line per mark. Notes are XML-escaped, and the response carries `Content-Security-Policy: default-src 'none'; img-src data:; style-src 'unsafe-inline'` and `nosniff`. An image that expired answers 410, since its marks outlive it.

**Expiry.** The daily cron (after the backup) deletes images, object and row, that are older than 90 days and whose card is not kept: an admin or superadmin sets `keep_as_example` with `PATCH /api/cards/:id`. Marks stay.

## Images on answers

The person who answers can attach up to 5 images (PNG, JPEG, WebP or GIF, 5 MB each) with the file field, by pasting, or in the app by dropping them anywhere on the open card (see Attached images under The app). Only the page and the app take them, as `multipart/form-data` on `POST /cards/:id/answer` or `POST /app/api/cards/:id/answer`; `POST /api/cards/:id/answers` stays JSON and ignores images. An answer may be only images.

The type comes from the bytes, not from what the browser declares. Too many (400), too large (413) or another type (415) refuses the whole answer. The objects are written to the `IMAGES` bucket under `answers/<answer_id>/<n>.<ext>` before the answer and its `answer_images` rows are inserted in one batch; if either step fails, the objects are removed and nothing is saved.

Each answer in `GET /api/cards/:id`, the `wait` response and the MCP card reads carries `images: [{n, url, content_type, bytes}]`, and the webhook body carries the same list as `answer_images`. `url` is a path on the desk host that needs the bearer token. MCP-only agents call `get_answer_image`.

Answer images are part of the answer: they are append-only and the 90-day expiry never deletes them.

## Prototypes

An agent uploads a static prototype to a card it created: HTML, CSS and JavaScript of any kind, htmx included. The person tries it inside the card and answers the card, before anything is built in a repository. There is no server logic, only files. `POST`, `PUT`, `PATCH` and `DELETE` to a file return that same file and write nothing, so `hx-post="saved.html"` shows a fixed response.

```bash
for f in index.html app.css app.js; do
  curl -sS --fail-with-body -X PUT "$DESK_URL/api/cards/$CARD_ID/prototype/$f" \
    -H "Authorization: Bearer $DESK_TOKEN" --data-binary "@$f"
done
curl -sS -X DELETE "$DESK_URL/api/cards/$CARD_ID/prototype" -H "Authorization: Bearer $DESK_TOKEN"   # remove all
```

The MCP client has the same upload: `upload_prototype({card_id, path, content, encoding})`, `encoding` `utf8` or `base64`.

| Rule | Value |
| --- | --- |
| who writes (upload and delete) | the agent that created the card; not after the card is closed |
| path | `a-z A-Z 0-9 . _ / -`, no `..`, no empty or `.` segment, at most 200 characters |
| size | 1 MB a file, 5 MB and 60 files a card (413, 413, 409) |
| served types | by extension: `html css js mjs json svg png jpg webp woff2 txt`, else `application/octet-stream` |

**Which question it belongs to.** In the app (`/app`) the prototype shows inside one question and never in the summary. On a card with two or more rows set `prototype: true` on that row (one row at most), at create or with an edit; until then an upload is refused (409) while the card is open. A card with one question needs no mark. A card made before this rule shows it in its first question. `GET /app/api/...` cards carry the row as `prototype_item`.

Once `index.html` exists, the app shows the prototype inside the card, and `GET /api/cards/:id` returns `prototype: {url, files}`. "Ver en grande" opens it over the whole window.

**Notes on a prototype.** The prototype host adds one hosted script, `/_desk/pins.js`, to every whole HTML page it serves (not to fragments). It runs only inside the card's frame: an "Annotate" button, then a click on the prototype places a numbered pin with a note box. The frame talks to the card with `postMessage`, checked by the frame's window, not its origin (the sandbox makes the origin `null`). Each note is sent with the answer, like a choice, as `proto_notes`: up to 50 of `{n, id, page, x, y, target, note}`, with `x` and `y` fractions of the page, `target` the text of what was clicked, `note` up to 1,000 characters. `GET /api/cards/:id` returns them on each answer, and the Timeline lists them. Migration `0018_proto_notes.sql` adds the column. Files live in the `IMAGES` bucket under `proto/<card_id>/`. The 90-day image expiry does not touch them.

### Turning it on

Give the Worker a second hostname, for example `desk-proto.example.com` beside `desk.example.com` (a second custom domain), and set two vars:

| Var | Value |
| --- | --- |
| `PROTO_HOST` | the second hostname, no scheme: `desk-proto.example.com` |
| `DESK_ORIGIN` | the desk's origin, the only one that may frame a prototype: `https://desk.example.com` |

While either is empty, or both name the same host, upload and delete answer 404 and no card shows a frame.

### Isolation

A prototype is code nobody reviewed, so it never runs with the desk's origin or cookies.

| Rule | Why |
| --- | --- |
| Only `PROTO_HOST` serves the files, and it serves nothing else: `/api`, `/login`, `/mcp`, `/static` and every page are 404 there | a prototype cannot reach the desk on its own host |
| The session cookie is host-only on the desk host | the browser never sends it to `PROTO_HOST` |
| Every response carries `Content-Security-Policy: sandbox allow-scripts allow-forms allow-modals; default-src 'self' 'unsafe-inline' data: blob:; connect-src 'self'; form-action 'self'; frame-ancestors <DESK_ORIGIN>`, `nosniff`, `Referrer-Policy: no-referrer` and no `Set-Cookie` | the page has an opaque origin, loads and sends nothing elsewhere, even opened full screen |
| The frame is `sandbox="allow-scripts allow-forms allow-modals"`, without `allow-same-origin` or `allow-top-navigation`; the card page's `frame-src` names only `PROTO_HOST` | the prototype cannot read or replace the card |

Because of the opaque origin:

- `localStorage`, `sessionStorage`, `document.cookie` and service workers fail. Keep state in memory.
- Scripts from a CDN are blocked. Upload every library as a file.
- The prototype host answers with `Access-Control-Allow-Origin: *`, else htmx, `fetch` and module scripts could not read the prototype's own files.

**The files have no sign-in.** Anyone who has the address, which holds the card's id, can read them. Put no secret and no personal data in a prototype.

## Who can do what

Two kinds of caller.

- **Agent**: `Authorization: Bearer dsk_...`. The desk stores only the SHA-256 of the token. An agent creates cards, reads cards, and edits or closes the cards it created. It never answers.
- **Agent signed in by a person**: `Authorization: Bearer dsa_...`, an access token from MCP sign-in (see Sign in from a chat app). It acts as an agent with the rights above and never answers. It may also list the person's pending cards and draft answers that the person confirms on the desk (see Answer from a chat). Its name is the client's name and the person who approved it, for example `Grok Build (ana@example.com)`.
- **Person**: `Authorization: Bearer <OIDC ID token>`. Any OpenID Connect issuer works. The desk checks the RS256 or ES256 signature against the issuer's JWKS, then `iss`, `aud`, `exp` and `nbf` with 60 seconds of skew. The role comes from the claim named by `OIDC_ROLE_CLAIM` (default `desk_role`).

The whole rule set is one table in `src/roles.js`.

| Role | Reads | Creates | Answers | Starts laps |
| --- | --- | --- | --- | --- |
| `superadmin` | all | all kinds | all kinds | yes |
| `admin` | all | all kinds | `plan_draft`, `judge_label`, `trace_note` | yes |
| `trainer` | all | none | `judge_label`, `trace_note` | no |
| `builder` | all | `plan_draft` | none | no |
| `support` | nothing (403 on every route but health) | none | none | no |

A person closes a card when they may answer its kind. An agent is told apart by the name on its token, so give each agent its own name.

## Desks

One deployment can serve several organizations, each on its own desk: its own cards, agent tokens, name, colour theme and tag colours (`src/desks.js`). The list is the Worker var `DESKS`, comma-separated `id:Name` pairs, ids lowercase letters, digits and dashes:

```jsonc
"vars": { "DESKS": "main:Acme,lab:Acme Lab" }
```

- **`main` always exists.** Every card and token made before desks existed belongs to it (migration 0022 adds the columns with that default), so old tokens and card links keep working. Without `DESKS` the desk is `main` alone and nothing changes.
- **Agent tokens.** A token acts on its own desk: `node scripts/new-agent-token.mjs planner --desk lab`. A token can also be given more desks, so one shared token (say, the one a network proxy injects for every cloud session) posts to a client's desk without a second secret: add a row to `agent_token_desks` (migration 0024), `INSERT INTO agent_token_desks (token_id, desk_id, added_at) VALUES ('<agent_tokens.id>', 'lab', '<now>')`. The token then acts on `lab` when it sends `X-Desk: lab` (creating, listing, unread answers; `GET /api/desks` lists its desks), and a card id of a desk it may use is found without the header, so a card moved to another desk keeps its links and waits. Any other `X-Desk` is refused with 403; no header keeps its own desk. Over MCP the request's `X-Desk` header applies to every call. A chat app signed in over OAuth acts on the desk in its `X-Desk` header when the person who approved it may use that desk, else on `main`.
- **People.** A person acts on the desk they picked: the `X-Desk` header on `/api`, or the switcher in the app, which keeps the choice in the `desk_current` cookie. Anyone with a role may use `main`; a superadmin may use every desk; anyone else needs a row in `desk_members`, set by a superadmin with `PUT /api/desks/<id>/members` `{"person_id": "<email>", "member": true}`. `GET /api/desks` lists the desks the caller may use.
- **Address.** With more than one desk the app lives at `/app/<slug>`: a desk's id, except `main`, which takes its name (`main:Acme` is `/app/acme`; `/app/main` also opens it). A bare `/app` redirects to the desk last opened, keeping the query; an unknown desk, or one the person may not use, redirects to theirs. Opening an address keeps that desk in the cookie, and the page sends `X-Desk` on every call to `/app/api/`, so two tabs can show two desks. The switcher goes to the other desk's address.
- **Isolation.** The server checks the desk on every read and write. A card or answer of another desk answers 404, whatever the route (`/api/cards/:id/*`, `/app/api/cards/:id/*`, `/cards/:id/*` images); lists, unread answers and pending cards hold only the caller's desk; replacing a card of another desk is refused. Slack sends a card only to linked people who may use its desk. `test/desks.test.mjs` checks this.
- **Settings.** The theme, the tag colours and the project name (Settings › Project) are per desk; `main` keeps the keys it always had and another desk stores `theme@<id>`, `tag_colors@<id>`, `project@<id>`. A desk without a project name shows its name from `DESKS`. The model scales stay one per deployment.
- **The app.** When a person may use more than one desk, the first button of the icon rail is the desk switcher: a square in each desk's colour with its initial. On a phone the desks are listed at the top of Más. Picking one reloads the app in that desk's colours.
- **Old links.** A card link (`/cards/<id>`) of another desk the person may use switches the app to that desk and opens the card.

## Themes

The desk's colours are one theme per desk, stored in D1 (`settings`, key `theme`, with its history). A colour picked in the app's Ajustes recolours the page at once: the app loads `GET /app/api/theme.css` (the current desk's theme, `no-store`) after the inline theme, and the desk switcher takes the new colour. A theme is a preset plus optional custom colours on top:

| Preset | Look |
| --- | --- |
| `forest` | the default: forest green to act |
| `ocean` | blue |
| `grape` | purple |
| `graphite` | black and white |
| `midnight` | a terminal look: teal, near-black surfaces at night |

A preset changes only the primary colour (and `midnight` the surfaces); the waiting amber stays. **Surfaces take a tint of the primary:** `base-100`, `base-200` and `base-300` are mixed with a pale (light) or deep (dark) shade of the primary (`colours()` in `src/theme.js`), so each preset's page reads in its own colour; a surface set by hand in custom colours keeps its value. The default look's tinted surfaces are written into `src/desk-theme.js` and `app/src/app.css`, and a test checks they match. Each preset carries both modes, and its dark set applies when the system is dark (`prefers-color-scheme`) unless the page is set to light, so a light set never paints over dark mode. `test/theme.test.mjs` checks every preset in both modes for 4.5:1 text contrast. **Red is for errors only:** no preset is red, a custom colour other than `error` is refused when it is red (hue within 20° of red, saturated), and a red one stored before the rule is ignored. The `rose` preset was removed for this; a desk that had it shows `forest`. Custom colours use the daisyUI colour names (`primary`, `primary-content`, `base-100` … `error-content`, listed by `GET /api/settings/theme` as `keys`), as `#rrggbb`, per mode:

**Own colour:** `hue`, a whole number from 50 to 330 (an OKLCH hue; the reds are left out), replaces the preset's primary in both modes: lightness 0.5 with white text in light, 0.8 with near-black text in dark, so every hue keeps 5.6:1 or more. Ajustes › Apariencia sets it with a slider; picking a preset clears it (`hue: null`).

```json
{ "preset": "ocean", "custom": { "light": { "primary": "#0e7490" }, "dark": { "primary": "#67e8f9", "primary-content": "#083344" } } }
```

`PUT /api/settings/theme` with that body, or the MCP tool `set_theme`, stores it; an agent token or a person whose role may set models can. A colour that leaves any text under 4.5:1 contrast (each `-content` on its colour, the page text on `base-100` and `base-200`) is refused with the pair and the ratio. Settings › Appearance shows one swatch per preset; picking one keeps the custom colours when they still pass the check. Each page carries only the colours the theme changes, in a `<style id="desk-theme">` after the desk's stylesheet.

## Model scales

Which model each role of the loop runs on, set by a person on the desk and read by agents. A
**scale** has an id (`standard`, `saver`, ...), a label and a table: rows are the roles (`judge`,
`build` and anything escalated, `mechanical`), columns are how a run is billed.

- **Usage sessions:** one column per client (`claude-code`, `codex`, `grok-build`), billed to that
  client's own plan. A cell offers only that client's provider's models.
- **API tokens:** one column for any call billed by an API key; any listed model.

A cell left "not set" is `null`: the run keeps its own model. One scale is **active**; a new scale
starts as a copy of the one shown, and the active scale cannot be removed. A tool that wraps another
client (a desktop or web front end over Claude Code or Codex) is not a column: its runs read the
column of the client underneath.

- **Page:** Ajustes › Modelos in the app. An admin or superadmin picks the active
  scale, edits, adds and removes scales; other roles that may read the desk see it read-only.
- **API:** `GET /api/settings/models` (any agent token, or a person who may read) returns
  `{active, scales, clients, model_ids, updated_at, updated_by}`. With
  `?billing=usage&client=<id>` or `?billing=api` it returns one column of the active scale,
  `{scale, label, active, billing, client, judge, build, mechanical, updated_at}`; `&scale=<id>`
  reads another scale. `PUT /api/settings/models` takes `{active, scales}` and only an admin or
  superadmin person may call it; an agent token gets 403.
- **MCP:** `get_models_scale({billing, client?, scale?})` returns one column; `list_scales()` the
  whole document. Both are read-only.
- **Allowed ids:** a built-in list of Claude model ids; the `MODEL_IDS` var (comma-separated)
  replaces it. A model's provider is read from its prefix (`claude-` Anthropic, `gpt-`, `o<digit>`
  and `codex-` OpenAI, `grok-` xAI); an id that matches none is offered in the API column only. The
  `MODEL_CLIENTS` var (`client:provider`, comma-separated) replaces the client list. Any other value
  is a 400.
- **History:** every change is also written to `settings_history`, which refuses updates and deletes.

## Deploy

Run from `desk/`. `wrangler.jsonc` holds no account id and no routes. Run `pnpm install --frozen-lockfile` first: the MCP endpoint's packages are bundled into the Worker.

```bash
npx wrangler@4 d1 create review-desk          # copy database_id into wrangler.jsonc
npx wrangler@4 d1 migrations apply review-desk --remote
npx wrangler@4 secret put NOTICE_SECRET       # the HMAC key for notices
```

Set `OIDC_ISSUER`, `OIDC_AUDIENCE` and `OIDC_JWKS_URL` under `vars` in `wrangler.jsonc` (for example `https://login.example.com/`, `review-desk`, `https://login.example.com/.well-known/jwks.json`). Your issuer must put one of the five role names in the `OIDC_ROLE_CLAIM` claim of the ID token. Until the three are set, only agents can sign in.

For the page, also set `OIDC_CLIENT_ID` under `vars`, and add two secrets:

```bash
npx wrangler@4 secret put OIDC_CLIENT_SECRET  # the client secret from the issuer
npx wrangler@4 secret put SESSION_SECRET      # 32 random bytes, for example: openssl rand -base64 32
```

At the issuer, register a confidential client with the redirect URI `https://<desk host>/auth/callback` (for example `https://desk.example.com/auth/callback`) and the scopes `openid email`. For sign-out to end the issuer session, also register the post-logout redirect URI `https://<desk host>/signed-out` and allow RP-initiated logout for the client. The `aud` of the ID token must equal `OIDC_AUDIENCE`, so set the audience to the client id or add an audience mapper. Until `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` and `SESSION_SECRET` are set, `/login` answers 503.

```bash
npx wrangler@4 deploy
```

Then add a custom domain (for example `desk.example.com`) in the Cloudflare dashboard under the Worker's Settings, Domains and Routes.

For interactive prototypes, add a second custom domain and set `PROTO_HOST` and `DESK_ORIGIN` (see Prototypes).

Create the buckets before the first deploy (see Backup, Images and marks): `npx wrangler@4 r2 bucket create review-desk-backups` and `npx wrangler@4 r2 bucket create review-desk-images`. Keep the image bucket private: the Worker is the only reader.

## Mint an agent token

```bash
node scripts/new-agent-token.mjs planner            # acts on the main desk
node scripts/new-agent-token.mjs planner --desk lab  # acts on the lab desk only (see Desks)
```

It prints the token once and an `INSERT` that stores its hash. Run the `INSERT`:

```bash
npx wrangler@4 d1 execute review-desk --remote --command "<the INSERT>"
```

To revoke a token: `UPDATE agent_tokens SET revoked_at = '<now>' WHERE name = 'planner'`.

**Rotate a token.** Tokens do not expire, so rotate by overlap: mint a new one under a new name (`planner-2`), give it to the agent, check the agent works, then revoke the old row as above. A card keeps the agent name it was created with, and an agent closes only cards made under its own name, so rotating to a new name leaves the old name's open cards for a person to close. The same token works on `/api` and `/mcp`.

## MCP

Agents can drive the desk through one MCP endpoint instead of calling the JSON API route by route. It is Code Mode: the agent writes a short JavaScript function, and the desk runs it in an isolated Dynamic Worker that can call a typed client and nothing else.

| | |
| --- | --- |
| Endpoint | `POST https://<desk host>/mcp`, Streamable HTTP, stateless (every request is independent; `GET` and `DELETE` answer 405), JSON responses |
| Auth | `Authorization: Bearer dsk_...`, an agent token (see Mint an agent token), or `Bearer dsa_...` from sign-in (see Sign in from a chat app). A person's ID token, a session cookie or no header gets 401 with `WWW-Authenticate: Bearer resource_metadata="<desk>/.well-known/oauth-protected-resource"` |
| Tools | `code` runs a function against the typed client; `describe_api` searches the client's calls and returns each one's JSON Schema; `wait_for_answer` waits for a person's answer (see Getting the answer); `get_answer_image` returns an attached image as an MCP image block; `get_theme` and `set_theme` read and set the colour theme (see Themes); `health` says whether the desk is up (see Before you call the desk); `how_to_use` returns the instructions below |
| Instructions | `initialize` returns `instructions` (`src/guide.js`): what the desk is for, when to post a card, which fields to fill, how to wait for the answer. Clients that do not show them to the model can call `how_to_use` |

**Configure an agent.** `GET /connect` (no sign-in) shows the config block for Claude Code, Codex, Grok Build and Cursor with this host's address, and how to save the token. Every block reads the token from `~/.config/cckit/desk-agent-token` or the `DESK_AGENT_TOKEN` variable; none holds it. The blocks are built in `src/guide.js`.

| Client | Where the token comes from |
| --- | --- |
| Claude Code | `"Authorization": "Bearer ${DESK_AGENT_TOKEN}"` in `.mcp.json` |
| Codex | `bearer_token_env_var = "DESK_AGENT_TOKEN"` in `~/.codex/config.toml` |
| Grok Build | `bearer_token_file = "~/.config/cckit/desk-agent-token"` in `~/.grok/config.toml`. Grok also loads `~/.cursor/mcp.json` but does not expand Cursor's `${env:VAR}`, so it sends the text as written and gets 401; its own entry with the same name wins |
| Cursor | `"Authorization": "Bearer ${env:DESK_AGENT_TOKEN}"` in `~/.cursor/mcp.json` |
| Any other client | the stdio bridge below |

**Stdio bridge.** `scripts/desk-mcp-bridge.mjs <desk>/mcp` is a stdio MCP server for a client that cannot send a header (Node 18 or newer, no dependencies). It reads the token from the file named by `DESK_TOKEN_FILE`, else `~/.config/cckit/desk-agent-token`, on every request, forwards each message to `/mcp`, and writes the answers, JSON or server-sent events, to stdout. A refused request becomes a JSON-RPC error for that id. The token is never printed.

**The client.** Inside `code` the model has one global, `codemode`, with these calls. Each one becomes the matching API request, sent with the caller's own token, so `roles.js` and the route checks decide what succeeds. A refused call throws an `Error` whose message starts `desk API <status>:`.

| Call | API route | Notes |
| --- | --- | --- |
| `cards_list({status?, kind?, conversation_id?, limit?})` | `GET /api/cards` | |
| `cards_get({id})` | `GET /api/cards/:id` | images and answers included |
| `cards_create({kind, title, body_md?, options?, items?, items_required?, links?, lap_id?, callback_url?, origin?, trace_id?, observation_id?, model?, requested_from?, author?, conversation_id?, conversation_title?, blocking?, irreversible?})` | `POST /api/cards` | |
| `edit_card({card_id, title?, body_md?, options?, items?, items_required?, links?, note})` | `PATCH /api/cards/:id` | only the agent's own open, unanswered cards (see Editing a card) |
| `cards_close({id})` | `POST /api/cards/:id/close` | an agent closes only its own cards |
| `cards_set_keep_as_example({id, keep_as_example})` | `PATCH /api/cards/:id` | admin people only, so an agent token always gets 403 |
| `wait_for_answer({card_id, after?, timeout_seconds?})` | `GET /api/cards/:id/wait` | also an MCP tool of its own |
| `my_pending()` | `GET /api/me/pending` | MCP sign-in only; also an MCP tool of its own |
| `propose_answer({card_id, choice?, note?})` | `POST /api/cards/:id/drafts` | MCP sign-in only; also an MCP tool of its own |
| `answers_list({card_id})` | `GET /api/cards/:id` | the card's answers with their marks |
| `images_upload({card_id, content_type, data_base64, item_id?})` | `POST /api/cards/:id/images` | same checks as the API: 5 MB, three types, 20 per card; `item_id` puts it in that row |
| `images_move({card_id, image_id, item_id})` | `PATCH /api/cards/:id/images/:image_id` | `item_id` null puts it back on the whole card |
| `images_replace({card_id, image_id, content_type, data_base64})` | `PUT /api/cards/:id/images/:image_id` | new id, same place and row; only before an answer |
| `images_delete({card_id, image_id})` | `DELETE /api/cards/:id/images/:image_id` | only before an answer |
| `upload_prototype({card_id, path, content, encoding})` | `PUT /api/cards/:id/prototype/<path>` | see Prototypes |
| `get_answer_image({card_id, answer_id, n})` | `GET /api/cards/:id/answers/:answer_id/images/:n` | returns `{content_type, bytes, data_base64}`; also an MCP tool of its own, which returns the image itself (a `code` result would cut it) |
| `images_marked_svg_path({answer_id, image_id})` | `GET /api/answers/:id/marked/:image_id.svg` | returns `{path}` after checking the route answers; fetch it with the token outside the sandbox |

```js
async () => {
  const open = await codemode.cards_list({ status: 'answered' });
  return Promise.all(open.cards.map((c) => codemode.answers_list({ card_id: c.id })));
}
```

**Limits.**

- No network. The Dynamic Worker is loaded with `globalOutbound: null`, so `fetch()` and `connect()` throw. Nothing is bound into it except the client.
- 30 seconds per run (`EXEC_TIMEOUT_MS` in `src/mcp.js`; the SDK default is 60).
- The result is cut to about 24,000 characters by the SDK, so return only what is needed.
- A request body is at most 8 MiB (an image of 5 MB as base64 fits). Larger gets 413.
- The runs are not logged on the desk; the cards and images they create are.

**Requirements.** The Worker needs the `LOADER` Worker Loader binding and the `nodejs_compat` flag, both in `wrangler.jsonc`. Dynamic Workers run on the Workers Paid plan; without `LOADER`, `/mcp` answers 503 and the rest of the desk is unaffected. Install the packages before deploying or testing: `pnpm install --frozen-lockfile` inside `desk/`.

**Packages.** `@cloudflare/codemode` (MIT) builds the typed client and runs the code; `@modelcontextprotocol/sdk` (MIT) serves the protocol; `zod` (MIT) describes the inputs; `@cfworker/json-schema` (MIT) is the validator the SDK needs where `eval` is blocked. Versions are pinned in `package.json`.

## Sign in from a chat app

A chat app that supports MCP authorization (OAuth 2.1) connects with the endpoint URL alone, no token to copy: Claude, ChatGPT, Codex, Grok and Cursor all do. The app registers itself, opens the desk in a browser, the person signs in with their desk account and presses Allow, and the app gets a token.

| Step | Route |
| --- | --- |
| The app calls `/mcp` and gets 401 with `resource_metadata` | `POST /mcp` |
| It reads the desk's metadata | `GET /.well-known/oauth-protected-resource`, `GET /.well-known/oauth-authorization-server` |
| It registers (public client, no secret) | `POST /oauth/register`: `redirect_uris` must be `https`, or `http` on `localhost` / `127.0.0.1`; at most 5 |
| The person signs in and allows it | `GET /oauth/authorize` (PKCE `S256` required, `resource` if sent must be `<desk>/mcp`) |
| It exchanges the code | `POST /oauth/token`, `grant_type=authorization_code` with `code_verifier` |
| It refreshes | `POST /oauth/token`, `grant_type=refresh_token` |

- **What the token can do.** The same as an agent token: create, read, edit and close its own cards. It never answers a card, so a chat app cannot decide for the person. It can list the person's pending cards and draft answers (below).
- **Lifetimes.** Access token (`dsa_`) 1 hour, refresh token (`dsr_`) 30 days, code 10 minutes and single use. Every refresh issues a new pair and ends the old one. The desk stores only SHA-256 hashes.
- **Who may approve.** Any role but `support`. The cards the app creates carry `Grok Build (ana@example.com)` as their creator.
- **Connect and disconnect.** `/connections` (Settings › Agents) gives the sign-in command for Claude Code, Codex, Grok Build, Cursor and Claude custom connectors, then lists the apps the person approved; Disconnect stops the access and refresh tokens at once. Signing an app in again replaces the person's open connection of the same client, and any never-used connection of an app with the same name, so a retried install leaves one entry; a connection that was used stays (another machine).
- **Needs** the page's sign-in to be configured (see Deploy) and migration `0010_oauth.sql`.

## Answer from a chat

A person signed in from a chat app (see Sign in from a chat app) can ask the chat what waits for them and answer from there. The chat only drafts; the person confirms on the desk.

1. `my_pending` lists the open cards the person may answer, by the role they had when they approved the app, each with its link.
2. `propose_answer({card_id, choice?, note?})` stores a draft and returns `confirm_url` (`/drafts/<id>`). No answer exists yet and no notice is sent. A draft carries no item choices: on a card with `items_required` it is refused (409), and the person answers on the desk.
3. The person opens the link, signed in with their own desk session, and presses Confirm. The answer is stored as theirs, with their current role, and the card shows it as drafted in that app. Discard drops the draft.

- **Why a link and not a code.** Everything the desk returns to the chat reaches the model. A code the model could send back would let it confirm without the person seeing the draft. The confirm form takes the person's session cookie and a CSRF token, which the app never holds.
- **Rules.** A draft lives 24 hours (410 after), is confirmed or discarded once (409 after), and only by the person it was drafted for (403 for anyone else). A closed card takes no draft. A draft records the card version it was written for; once the card is edited the draft can no longer be confirmed (409), and the page says to answer the current version on the card. A hand-minted `dsk_` token gets 403 on both tools: it has no person.
- **Needs** migration `0012_answer_drafts.sql`. An app approved before it has no role on file: approve it again to use these tools.

## Before you call the desk

Check health once, and reuse the result for about 5 minutes instead of checking before every call. Use `GET /api/health` (no token) or the MCP tool `health`. When the desk is down, continue with work that needs no decision, retry later, and if you are blocked, tell the person through your own channel. If the MCP endpoint itself fails, ask `GET /api/health`.

```json
{"ok": true, "db": "ok", "images": "ok", "notices": {"failed": 0, "stuck": 0},
 "version": "2026-11-01", "checked_at": "2026-12-01T12:00:00.000Z"}
```

| Field | Meaning |
| --- | --- |
| `ok` | true when `db` is `ok`. The status is 200 then, else 503 |
| `db` | `ok` or `error` |
| `images` | `ok`, `missing` (no `IMAGES` binding) or `error` |
| `notices` | `failed`: undelivered after the last attempt. `stuck`: more than 15 minutes overdue. `null` when they cannot be read |
| `version` | the `DESK_VERSION` var, else the Worker's compatibility date. Set it at deploy, for example `npx wrangler@4 deploy --var DESK_VERSION:$(git rev-parse --short HEAD)` |

The response carries `Cache-Control: public, max-age=15`.

## Getting the answer

The desk works with any agent, of any vendor. Pick what the agent can do:

| Way | For an agent that | Needs |
| --- | --- | --- |
| Callback (webhook, see Notices) | runs as a server | an https `callback_url` on the card |
| Long poll over HTTP | can make HTTP requests but has no https endpoint | a token |
| `desk-wait.sh` | can run a shell command, for example a coding agent session running it in the background | bash, curl, a token |
| MCP tool `wait_for_answer` | speaks MCP | the MCP endpoint (see MCP) |

### Long poll

`GET /api/cards/:id/wait?after=<answer_id>&timeout=<seconds>`, with a bearer token like the other `/api` routes. It returns:

- **200** with the card and its answers (the body of `GET /api/cards/:id`) as soon as the card has an answer newer than `after`, or any answer without `after`, or when the card is closed.
- **204** with no body when `timeout` seconds (default and maximum 25) pass first. Ask again.
- **404** for an unknown card; **400** for an `after` that is not an answer of this card.

While it waits, the desk reads D1 about every 2 seconds, so each waiting agent costs database reads.

### Script

`scripts/desk-wait.sh` loops on the long poll. Copy the file to where the agent runs; it needs only bash and curl.

```bash
DESK_URL=https://desk.example.com DESK_TOKEN=dsk_... bash desk-wait.sh <card_id> [--max-seconds N]
```

| Exit | Meaning |
| --- | --- |
| 0 | answered; the card and its answers are printed as JSON |
| 1 | the desk refused the request (the status and body go to stderr) |
| 2 | wrong arguments or a missing `DESK_URL` or `DESK_TOKEN` |
| 3 | the card was closed without an answer |
| 4 | `--max-seconds` passed |
| 5 | the desk is down: the health check failed |

It checks health before it waits (5 second limit). A network error, a 429 or a 5xx is retried with backoff; after 3 network errors or 5xx in a row it checks health again. A session that runs it as a background command learns of the answer when the command ends.

### MCP tool

`wait_for_answer({card_id, after?, timeout_seconds?})` is the same long poll. It returns `{answered: true, status, answers}`, or `{answered: false}` when the time passes (call again) or the card closed without an answer (`status: "closed"`).

### Answers nobody read

A background command lives at most two hours, and a cloud session's container can be stopped while it is idle, so a person can answer after the asking agent stopped waiting. That answer then wakes nobody. The desk records when an agent first reads each answer: `GET /api/cards/:id` and the wait route mark every answer of the card as read when the token is an agent's. A person's read marks nothing. Each answer in `GET /api/cards/:id` carries `read_by_agent_at` (`null` while unread), and the answered card shows "the agent has not read it yet" next to an unread answer.

`GET /api/answers/unread` (MCP `answers_unread`) lists the unread answers, oldest first, with `answer_id`, `answered_at`, `card_id`, `title`, `status`, `requested_from`, `origin`, `author` and `url`; at most 200. The list marks nothing. Whoever coordinates the agents reads it on a schedule and tells each asking thread (`requested_from`) about its answer. Answers given before the list existed count as read.

An agent that asks therefore does two things after posting a blocking card: it starts `desk-wait.sh` in the background, and it schedules a check-in that outlives the container (for a Claude Code cloud session, `send_later`, about 12 hours out, again until the card is answered or closed, at most 7 days). Either one that finds the answer reads the card, which marks it read.

## Slack

Optional. With a Slack app installed, a person answers cards from Slack: each card that blocks an agent arrives as one direct message with its options as buttons, plus "Add a note" (a form with an optional option and a note) and "Open on the desk". The answer goes through the same code as an answer on the page: stored append-only, sent on as notices, scored in Langfuse. The message is then updated in place; it is never sent twice.

### Turning it on

1. Create a Slack app from a manifest at `https://api.slack.com/apps` (Create New App, From a manifest). `slack-manifest.example.json` is one: replace `desk.example.com` with your desk's host. It asks for `chat:write` and `im:write`, sends button clicks to `https://<desk host>/slack/interactions`, and makes the app's messages tab read-only.
2. Install it to the workspace.
3. Store its two credentials as Worker secrets:

```bash
npx wrangler@4 secret put SLACK_BOT_TOKEN        # OAuth & Permissions: Bot User OAuth Token (xoxb-...)
npx wrangler@4 secret put SLACK_SIGNING_SECRET   # Basic Information: App Credentials, Signing Secret
```

4. Set vars: `DESK_ORIGIN` (`https://<desk host>`), `SLACK_INVITE_USER_IDS` (comma-separated Slack member ids, from a profile's "Copy member ID"), optionally `SLACK_TEAM_ID` (answers from any other workspace are refused) and `SLACK_SEND` (`all` sends every new card; anything else sends only blocking ones).
5. Deploy and apply the migrations. Within 5 minutes the cron sends each invited user a link. They open it signed in to the desk and press Link.

Until `SLACK_BOT_TOKEN`, `SLACK_SIGNING_SECRET` and `DESK_ORIGIN` are all set, the desk sends nothing and `/slack/interactions` answers 404.

### Who may answer from Slack

An answer from Slack is stored only when all of these hold:

- The request carries Slack's signature (`X-Slack-Signature`, HMAC-SHA256 of `v0:<timestamp>:<body>` with the signing secret) and its timestamp is less than 5 minutes old. Otherwise: 401, nothing stored.
- The Slack user is linked to a desk person (table `slack_links`). A link is made only through a one-time token the bot sends to that user by direct message, valid for 10 minutes, used by a person signed in to the desk. "Send a new link" in that message makes a new one.
- The link is fresh: every desk sign-in of the person refreshes the role it answers with. A link not refreshed for 30 days answers nothing until the person signs in again.
- The person's role may answer the card's kind (see Who can do what).

Agent tokens have no Slack route, and typed messages are never read: only button clicks and the note form count. The answer records `answered_via` (`desk` or `slack`) and the Slack user id.

### What stays on the desk

A card is answered on the desk, and its Slack message holds only a summary and "Open on the desk", when it is `irreversible`, its body is longer than 2,500 characters, or it has items, images or a prototype. A click on such a card is refused too.

### What gets sent

A message goes to every linked person whose role may answer the card's kind, when the card is open and blocking (or always, with `SLACK_SEND=all`). The table `slack_messages` holds one row per card and person with what the message last showed; when the card is answered or closed, or gets an image or a prototype, the message is updated. A post or an update that failed is made by the cron, for cards of the last 7 days.

## Notices

After an answer is stored, the desk also sends it on. Each destination has its own row in `notices` (column `target`), is tried at once and, when it fails, is retried by the cron (every 5 minutes) with exponential backoff, up to 10 attempts; the row stays after that. The answer is stored first and is never lost.

| Target | When |
| --- | --- |
| `callback` | the card has a `callback_url` |
| `langfuse` | the card has a `trace_id` and the three Langfuse settings are set |

### Callback

The desk POSTs JSON to the card's `callback_url`:

```json
{"card_id": "...", "answer_id": "...", "kind": "judge_label", "title": "...", "options": ["pass", "fail"], "items": [],
 "origin": null, "trace_id": null, "model": null, "requested_from": null, "author": null, "conversation_id": null, "conversation_title": null, "choice": "pass", "choices": {}, "note": null,
 "answered_by": "someone@example.com", "answered_at": "2026-12-01T12:00:00.000Z",
 "marks": [{"image_id": "...", "n": 1, "kind": "point", "x": 0.4, "y": 0.6, "w": null, "h": null, "note": "smudge"}],
 "images": [{"image_id": "...", "svg_path": "/api/answers/<answer_id>/marked/<image_id>.svg"}],
 "answer_images": [{"n": 1, "url": "/api/cards/<card_id>/answers/<answer_id>/images/1", "content_type": "image/png", "bytes": 1234}]}
```

Headers: `X-Desk-Timestamp` (Unix seconds) and `X-Desk-Signature: sha256=<hex>`, the HMAC-SHA256 of `"<timestamp>.<body>"` with `NOTICE_SECRET`.

Callback delivery is at least once, so the receiver should treat `answer_id` as an idempotency key.

Verify on the receiving side:

```js
import { createHmac, timingSafeEqual } from 'node:crypto';

function verify(secret, headers, rawBody) {
  const timestamp = headers['x-desk-timestamp'];
  const expected = 'sha256=' + createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
  const given = headers['x-desk-signature'] || '';
  const fresh = Math.abs(Date.now() / 1000 - Number(timestamp)) < 300;
  return fresh && given.length === expected.length && timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}
```

Check the signature over the raw body, before parsing it.

### Langfuse score

When the card has a `trace_id`, each answer is also written to [Langfuse](https://langfuse.com) as a score, so a judge or a planner can learn from it. Set both keys and the base URL; with one missing nothing is sent.

```bash
npx wrangler@4 secret put LANGFUSE_PUBLIC_KEY
npx wrangler@4 secret put LANGFUSE_SECRET_KEY
# under vars: "LANGFUSE_BASE_URL": "https://us.cloud.langfuse.com" (your Langfuse host)
```

The desk sends `POST <base>/api/public/scores` with Basic auth:

| Field | Value |
| --- | --- |
| `id` | the answer id, so a retry overwrites the score instead of adding one |
| `traceId`, `observationId` | from the card; `observationId` only when it has one |
| `name`, `dataType` | `desk_answer`, `CATEGORICAL` |
| `value` | the card's choice; without one, `items` when the answer has item choices, else `note` |
| `comment` | the item choices as `id=choice; …`, then the note, cut to 1000 characters. A list that does not fit ends in `+N more`; a long note keeps at least 300 of them |
| `metadata` | `card_id`, `kind`, `title`, `card_version` |

No `source` is sent, so the score shows as an API score: Langfuse accepts an `ANNOTATION` score without a score config and then drops it.

## Backup

A cron at `0 6 * * *` (06:00 UTC) exports the whole D1 database to the R2 bucket bound as `BACKUPS` (`review-desk-backups` in `wrangler.jsonc`; rename it there if you use another). The 5-minute cron still only retries notices. The same daily run then deletes expired images (see Images and marks).

- **Object:** `d1/<YYYY-MM-DD>.json.gz`, one gzip-compressed JSON document: `{format: "review-desk-backup", version: 1, created_at, schema, tables: {<name>: {columns, rows}}}`. `schema` holds the CREATE statements of tables, indexes and triggers, so the append-only triggers on `answers` come back with the data. Tables are read in pages of 500 rows by `rowid`. `sqlite_*`, `_cf_*` and `d1_*` tables are skipped. A BLOB is stored as `{"$blob": "<hex>"}`.
- **Row counts:** each object carries `customMetadata` `rows_<table>`, so `wrangler r2 object get` or the dashboard shows what a backup holds without opening it.
- **Retention:** the newest 30 objects under `d1/` stay; the job deletes older ones after each write. Other keys are left alone.
- **No binding:** without a `BACKUPS` binding the job logs `backup skipped` and returns.
- **Not covered:** Langfuse traces and scores stay in Langfuse Cloud; this backup holds the desk database only.

The export is a set of separate reads, not one snapshot. An answer written while the job runs can appear in `answers` but not yet in a later table read, or the reverse; run a restore check before relying on a backup.

### Restore

Restore loads into an **empty** database. `d1_migrations` is not in the backup, so the restored database has no migration history: do not run `d1 migrations apply` against it afterwards without checking it first.

```bash
# 1. fetch the backup you want
npx wrangler@4 r2 object get review-desk-backups/d1/2026-12-01.json.gz --remote --file backup.json.gz

# 2. turn it into SQL (schema, then INSERTs, then indexes and triggers)
node scripts/restore-backup.mjs backup.json.gz --out restore.sql

# 3. create an empty database and load the SQL
npx wrangler@4 d1 create review-desk-restored          # copy database_id into wrangler.jsonc
npx wrangler@4 d1 execute review-desk-restored --remote --file restore.sql
```

The script refuses a file whose `format` is not `review-desk-backup` or whose `version` is not 1. It also reads an uncompressed `.json`. Check the result before switching the Worker over, for example `npx wrangler@4 d1 execute review-desk-restored --remote --command "SELECT count(*) FROM answers"` against the `rows_answers` metadata of the object.

## Test

```bash
bash desk-test.sh
```

The tests need `pnpm install --frozen-lockfile` inside `desk/` first. Without `desk/node_modules` the script skips with a one-line notice and exits 0, unless `CI` is set, in which case it fails. CI installs `desk/` before the gate.

The tests run the API and the pages (sign-in against a fake issuer, CSRF, escaping, roles) against a real SQLite database through a D1-shaped adapter (`test/d1-sqlite.mjs`) and an in-memory R2 bucket (`fakeR2` in `test/helpers.mjs`). The script skips with a note when Node is missing or has no `node:sqlite`.
