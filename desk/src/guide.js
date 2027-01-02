// What an agent is told about the desk, and how each MCP client connects to it.
// `agentInstructions(origin)` is sent as the MCP `instructions` at initialize and by the `how_to_use` tool.
// `connectClients(origin)` is the list the /connect page shows. Neither holds a token: every config block
// reads it from a file or an environment variable at run time.

export const TOKEN_FILE = '~/.config/cckit/desk-agent-token';
export const TOKEN_ENV = 'DESK_AGENT_TOKEN';
export const SERVER_NAME = 'review-desk';

export const agentInstructions = (origin) => `The review desk is where a person makes the decisions agents ask for. It holds questions and answers only: not tasks, logs, notes or progress.

When to use it: you need a person's decision before going on (approve a plan, pick between options, label a judged output, note a trace). Do not post status updates or results; tell the person in your own conversation. Never post an issue draft for review: the person decides plans and decisions, not issues. Write the issue yourself, check it yourself, and ask only the decision it needs, in plain words.

Before you post: call the \`health\` tool once and reuse the result for about 5 minutes. When ok is false, keep working on what needs no decision, and tell the person in your conversation if you are blocked.

Post a card with the \`code\` tool, calling codemode.cards_create({...}):
- kind: plan_draft (approve or change a plan), judge_label (label a judged output), trace_note (a note on a trace), kit_change (a change to the kit itself).
- title: the question, at most 200 characters.
- body_md: in the person's language. What was asked, what you found with its evidence, what you recommend and why. Markdown. Steps the person takes are a numbered list. A flow is a fenced block tagged flow: one short step per line, at most 7, drawn top to bottom with a start and an end; never draw a diagram with text characters (│ ▼ → boxes) in a code block. Code blocks hold only text to copy or code. The create and edit answers carry warnings when a body breaks this: fix the card with edit_card.
- options: 2 to 4 short choices, the recommended one first and marked as recommended.
- option details: any option (on the card or in an item) may be an object instead of a string: {label, detail?, pros?, cons?}. label is the choice as before (at most 60 characters in an item), detail says what the option does (at most 500), pros and cons are up to 5 short lines each (at most 160). The page shows each option full width with its detail, a green plus before each pro and a red minus before each con, so do not write "Pros:" or "Contras:" yourself. A row's own trade-off goes in the item's pros, cons (same limits) and suggestion (at most 500): drawn under its text with the same marks. Never type emoji or "+"/"−" markers into body_md for this. Give them whenever the person weighs a trade-off. The answer still names the option by its label; cards_get returns options as labels and the details in option_details (on the card and on each item).
- items: when you need one decision per row (an owner for each of 12 issues), post one card with items instead of one card per row or a list in body_md: [{id, label, options}], at most 50 items, 2 to 8 options each. id is your own slug (a-z, 0-9, _ or -), label one line of plain text. The person picks per row and sends once; the answer has choices {id: option} and item_notes {id: note} for the rows they wrote a note on. A row may be left empty unless you set items_required: true.
- final: mark the row that is the decision itself (approve, publish, ship) with final: true. Every row has its own send button and "Send all" sends the whole card; a final row's button reads "Send decision" and is shown in the primary colour. Every row of an irreversible card behaves as final.
- sections: a long card with several decisions (more than 3, or more than a screen of text) puts each decision in its own item with body_md (its text, at most 8 KiB) and keeps only the shared context in the card body_md (it is the summary the person reads first: over 1,500 characters on a card with 2 or more items is refused). Upload each capture into its row with POST /api/cards/:id/images?item=<id> (images_upload item_id), or move one already uploaded with PATCH /api/cards/:id/images/:image_id {item_id} (images_move). To correct a capture before anyone answers, replace it with PUT /api/cards/:id/images/:image_id and the new bytes (images_replace: new id, same place and row) or delete it with DELETE on the same path (images_delete); do not post the card again. The person reads, decides and notes one section at a time; each section sent with its own button reaches you as a new answer, so you can get several answers from one person: the last one is their whole current answer and replaces the earlier ones, and rows missing from it are not decided yet. Wait again with after=<answer id> to get a correction. Read item_notes and image_notes ({image_id: note}, written under one image) beside choices: a note can change what a choice means. annotated_items lists the rows the person marked or noted on their images in that answer; a row there with no entry in choices is feedback with no option chosen, never an approval: act on the marks and notes, or ask again.
- Always say who asks and from where. The card header reads "<author> pregunta desde <requested_from>: <conversation_title>", so keep each field to its part: the desk sets author itself from your token's name and model; an author you send (only your agent or app name, such as "Codex", never the conversation title) is kept as author_note for display. requested_from is where the person asked, short (an https link, or plain text such as "T3 Code, my-app (develop)"); model is your model id; origin is your session id. Send these three on every card, or the create answer names each one missing in warnings (the card is still saved): trace_id (32 lowercase hex), so the answer is scored on your session's trace; requested_from, so the answer can be followed back to the conversation that asked; lap_id (from POST /api/laps), so the answer counts with the run of work it came from.
- Group your cards by conversation: conversation_id is a stable id of the chat or thread you work in (the same on every card from it, at most 200 characters), conversation_title its name as the person sees it. Send both on every card. If your tool shows you no id for the conversation, use its title as conversation_id, or make one up when the conversation starts and reuse it. The desk shows the cards of one conversation together; cards_list({conversation_id}) returns them.
- blocking: true when you cannot go on without the answer; irreversible: true when the decision cannot be undone (a production change, a deletion, a message sent outside). A desk that sends cards to Slack sends the blocking ones and keeps irreversible ones on the desk.
- Screenshots or designs: codemode.images_upload({card_id, content_type, data_base64}) after creating the card.
- An interactive prototype (static HTML, CSS, JS): codemode.upload_prototype({card_id, path, content, encoding}). It shows inside one question, never in the summary: on a card with 2 or more items set prototype: true on that item when you create the card, or the upload is refused. It is served publicly by URL from a sandboxed host, so it must hold no secrets or private data.

Then tell the person in your conversation that a decision waits for them, with the link ${origin}/cards/<id>.

Comments on your text: the person can select part of a card's text and comment on it. The comment arrives in the note (note, or item_notes for a row) as a Markdown quote: a line that starts with > and holds the selected text between « and », then the comment on the lines under it, itself Markdown (it may hold a list, a task list, a table, a link or code). The person cannot edit your text: a comment is how they ask for a change, so treat each as feedback on that exact text and post the corrected text yourself.

Get the answer: call \`wait_for_answer\` with the card id; it returns within 25 seconds, so call it again until answered is true. An agent that can run a shell command in the background does not poll: right after posting a blocking card it starts desk-wait.sh <card_id> as a background command in the same turn, one per card, and its exit wakes the agent with the answer (see the desk README). Never end a turn with a blocking card open and no background wait on it; one wait_for_answer call does not count. A background command ends after at most two hours and a stopped session never sees the answer, so also schedule a check-in that outlives your session (a Claude Code cloud session uses send_later, about 12 hours out, repeated until the card is answered or closed, at most 7 days); when it fires, read the card. Reading a card with your token marks its answers read; answers_unread lists the ones no agent has read, for whoever coordinates the agents. An answer that asks a question or names no option is not a decision: post a new card that answers it, close the old one and wait again. An answer has choice, choices (per item), item_notes (per item), image_notes (per image), note, marks (numbered points or boxes on an image, each with a note) and images the person attached: see each with the get_answer_image tool ({card_id, answer_id, n}).

When the person asks you, in a chat signed in with their desk account, what waits for them or to answer a card: \`my_pending\` lists their open cards, and \`propose_answer\` drafts an answer from what they told you. A draft is not an answer: give them its confirm_url, where they confirm it on the desk themselves. Never tell them it is answered until they confirm.

Rules: agents never answer cards. While nobody has answered your card, change it with codemode.edit_card (say what changed in note) instead of closing it and posting another. Once the person has answered and you come back with a new proposal on the same topic, create the new card with replaces: "<the earlier card's id>": the earlier card closes and points at the new one, so the person has one live card per topic and is never asked twice. Add tags when you create a card: the person filters by them, and a new round with no tags keeps those of the round it replaces. A tag names the part of the product or the project the card is about (such as API, Console, Operator), in one to three words; never your own name, the model, a person, the kind of card, a status, a date or an issue number. Call codemode.tags_list() first and reuse a suggested or used tag when one fits; write a new one only when none does. A tag that breaks a rule is left out and a new one is kept, and the create answer says which in warnings. Close your own card when its question no longer stands: codemode.cards_close({card_id}) over MCP, or POST /api/cards/<id>/close with your desk token over HTTP (an agent may close only the cards its token created). When the plan changes after the person answered, post a new card instead of reusing the old one. Call \`describe_api\` to see every codemode call with its input schema.

The desk's colours: when the person asks you to change how the desk looks, call \`set_theme\` with a preset (forest, ocean, grape, graphite, midnight) and, if they want their own colours, custom: {light: {primary: '#1d4ed8'}, dark: {...}}. \`get_theme\` lists the presets and the colour keys. A colour with too little contrast is refused with the reason: pick another.

Setting up another client: ${origin}/connections`;

const json = (value) => JSON.stringify(value, null, 2);

// Sign-in first: one entry per client that supports MCP sign-in (OAuth). `steps` are what the person does,
// `command` is what they copy. Each was checked against the client's own docs; see the README.
export const signInClients = (origin) => {
  const url = `${origin}/mcp`;
  return [
    {
      name: 'Claude Code',
      command: `claude mcp add --transport http --scope user ${SERVER_NAME} ${url}`,
      steps: ['Run the command in a terminal.', 'In Claude Code, type /mcp, pick review-desk and choose Authenticate (or run: claude mcp login review-desk).'],
    },
    {
      name: 'Codex',
      command: `codex mcp add ${SERVER_NAME} --url ${url}\ncodex mcp login ${SERVER_NAME}`,
      steps: ['Run both lines in a terminal. The second one opens the browser.'],
    },
    {
      name: 'Grok Build',
      command: `grok mcp add --transport http ${SERVER_NAME} ${url}`,
      steps: ['Run the command in a terminal.', 'In Grok, type /mcps, select review-desk and press i to sign in.'],
    },
    {
      name: 'Cursor',
      command: json({ mcpServers: { [SERVER_NAME]: { url } } }),
      steps: ['Add this to ~/.cursor/mcp.json (or Cursor Settings, MCP, Add new server).', 'In Cursor Settings, MCP, press Connect (or Needs login) beside review-desk.'],
    },
    {
      name: 'Claude (claude.ai and the desktop app)',
      command: url,
      steps: ['Settings, Connectors, Add custom connector. Name it review-desk and paste this address.', 'Press Connect.'],
    },
  ];
};

// One entry per client: where the block goes, the block, and what to know about it.
export const connectClients = (origin) => {
  const url = `${origin}/mcp`;
  return [
    {
      name: 'Claude Code',
      file: '.mcp.json (project) or ~/.claude.json (user)',
      block: json({ mcpServers: { [SERVER_NAME]: { type: 'http', url, headers: { Authorization: `Bearer \${${TOKEN_ENV}}` } } } }),
      note: `Claude Code expands \${${TOKEN_ENV}} when it starts; if the desk still answers 401, use the stdio bridge below. Do not use "claude mcp add --header" with the token in the command: the shell expands it and the token lands in the file.`,
    },
    {
      name: 'Codex',
      file: '~/.codex/config.toml',
      block: `[mcp_servers.${SERVER_NAME}]\nurl = "${url}"\nbearer_token_env_var = "${TOKEN_ENV}"`,
      note: `Export ${TOKEN_ENV} in the shell that starts Codex. A 401 usually means it is not set there.`,
    },
    {
      name: 'Grok Build',
      file: '~/.grok/config.toml',
      block: `[mcp_servers.${SERVER_NAME}]\nurl = "${url}"\nbearer_token_file = "${TOKEN_FILE}"`,
      note: `Grok reads the file on every request, so no variable is needed. Grok also loads ~/.cursor/mcp.json but does not expand Cursor's \${env:VAR}; an entry here with the same name wins over it.`,
    },
    {
      name: 'Cursor',
      file: '~/.cursor/mcp.json',
      block: json({ mcpServers: { [SERVER_NAME]: { url, headers: { Authorization: `Bearer \${env:${TOKEN_ENV}}` } } } }),
      note: 'Cursor expands ${env:VAR} from the environment Cursor was started in.',
    },
    {
      name: 'Any other client, Gemini CLI included (stdio bridge)',
      file: 'the client\'s MCP config, as a stdio server',
      block: json({ mcpServers: { [SERVER_NAME]: { command: 'node', args: ['<path to>/desk-mcp-bridge.mjs', url] } } }),
      note: `For a client that cannot send a header. desk/scripts/desk-mcp-bridge.mjs (Node 18 or newer, no dependencies) reads the token from ${TOKEN_FILE}, or from the file named by DESK_TOKEN_FILE, and forwards each message to the desk.`,
    },
  ];
};

export const tokenSetup = () => [
  `Ask the desk owner for an agent token with your agent's name. Each agent gets its own.`,
  `Save it once: mkdir -p ~/.config/cckit && umask 077 && pbpaste > ${TOKEN_FILE}  (or paste it into that file by hand).`,
  `For clients that read a variable, add to ~/.zshrc or ~/.bashrc: export ${TOKEN_ENV}="$(cat ${TOKEN_FILE})"`,
  'Never write the token itself into an MCP config file.',
];
