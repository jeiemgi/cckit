// MCP server for agents, in Code Mode. POST /mcp speaks stateless Streamable HTTP and exposes one `code`
// tool (the SDK's) plus `describe_api`, `wait_for_answer`, `get_answer_image`, `get_models_scale`, `list_scales`, `get_theme`, `set_theme`, `health` and `how_to_use`, and sends `instructions` (src/guide.js) at initialize. The model writes an async arrow function; it runs in a Dynamic Worker
// with no network, and its only way out is the typed `codemode` client below. Each client call is turned into
// a request to the desk's own API, carrying the caller's bearer token, so roles.js stays the only place that
// decides what an agent may do.
//
// This module imports nothing that needs the Workers runtime, so tests run it in Node with a stand-in
// executor. src/worker.js builds the real DynamicWorkerExecutor from `sandboxOptions`.

import { PRESET_IDS } from './theme.js';
import { codeMcpServer } from '@cloudflare/codemode/mcp';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { CfWorkerJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/cfworker';
import { z } from 'zod';
import { authenticate } from './auth.js';
import { HttpError, json } from './http.js';
import { wwwAuthenticate } from './oauth.js';
import { agentInstructions } from './guide.js';
import { KINDS } from './roles.js';
import { MAX_ANSWER_IMAGES } from './answer-images.js';
import { MAX_FILE_BYTES, validPath } from './prototype.js';

// Per sandbox run, in milliseconds. The SDK default is 60 s; an agent's desk calls are D1 reads and writes.
export const EXEC_TIMEOUT_MS = 30 * 1000;
// A request body the transport will read. The biggest legitimate call is an image upload: 5 MB as base64.
export const MAX_MCP_BODY_BYTES = 8 * 1024 * 1024;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_BASE64_CHARS = Math.ceil((MAX_IMAGE_BYTES * 4) / 3) + 4;
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const ORIGIN = 'https://desk.internal';

// What the Worker hands DynamicWorkerExecutor. `globalOutbound: null` makes fetch() and connect() throw in
// the sandbox; nothing is bound into it except the dispatchers the executor adds.
export const sandboxOptions = (env) => ({ loader: env.LOADER, globalOutbound: null, timeout: EXEC_TIMEOUT_MS });

const enc = encodeURIComponent;

const toBase64 = (bytes) => {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};

const fromBase64 = (value, name) => {
  try {
    return Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
  } catch {
    throw new Error(`${name} is not valid base64`);
  }
};

// Builds the tool table for one caller. `call(method, path, init)` runs a desk API request as that caller and
// returns the Response.
export function deskTools(call) {
  // Loose, so an unknown key reaches the desk API and is refused there with a message.
  const option = z.union([z.string(), z.object({ label: z.string(), detail: z.string().optional(), pros: z.array(z.string()).optional(), cons: z.array(z.string()).optional() })]);
  const items = z.array(z.looseObject({ id: z.string(), label: z.string(), options: z.array(option), body_md: z.string().optional(), final: z.boolean().optional(), prototype: z.boolean().optional(), pros: z.array(z.string()).optional(), cons: z.array(z.string()).optional(), suggestion: z.string().optional() })).optional();
  const read = async (res) => {
    let data = null;
    try {
      data = await res.json();
    } catch {
      // not JSON: report the status below
    }
    if (!res.ok) throw new Error(`desk API ${res.status}: ${data && data.error ? data.error : 'request failed'}`);
    return data;
  };
  const jsonBody = (body) => ({ body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });

  return [
    {
      name: 'cards_list',
      description:
        'List cards, newest first. Filter by status, kind and conversation_id (the cards of one conversation, to pick up where it left off); limit is 1 to 200 (default 100).',
      shape: {
        status: z.enum(['open', 'answered', 'closed']).optional(),
        kind: z.enum(KINDS).optional(),
        conversation_id: z.string().max(200).optional(),
        limit: z.number().int().min(1).max(200).optional(),
      },
      run: async ({ status, kind, conversation_id, limit }) => {
        const q = new URLSearchParams();
        if (status) q.set('status', status);
        if (kind) q.set('kind', kind);
        if (conversation_id) q.set('conversation_id', conversation_id);
        if (limit) q.set('limit', String(limit));
        const qs = q.toString();
        return read(await call('GET', `/api/cards${qs ? `?${qs}` : ''}`));
      },
    },
    {
      name: 'cards_get',
      description: 'One card with its items, images and answers (oldest first, with their item choices as {item_id: option}, item notes as {item_id: note}, marks and attached images).',
      shape: { id: z.string() },
      run: async ({ id }) => read(await call('GET', `/api/cards/${enc(id)}`)),
    },
    {
      name: 'cards_create',
      description:
        'Create a card: a question for a person. title up to 200 characters, body_md up to 64 KiB, options up to 10 strings or {label, detail?, pros?, cons?} objects (detail at most 500 characters, up to 5 pros and 5 cons of at most 160: the page draws a green plus per pro and a red minus per con; options as returned are labels, details are in option_details), items to ask one choice per row (at most 50 of {id, label, options, body_md?, final?}: id a unique slug of a-z, 0-9, _ or -, at most 64; label plain text, at most 200; 2 to 8 options of at most 60, each a string or the same object; body_md (Markdown text for that row, at most 8 KiB, turns the card into sections); pros, cons and suggestion: the trade-off of that row, drawn with the same marks; final: true for the row that is the decision itself, sent only by its own button; the answer has choices {item_id: option} and item_notes {item_id: note}), items_required: true when every row must be chosen, links up to 20 https URLs, callback_url an https URL that gets the signed notice, origin (at most 200 characters) your session id, sent back in the notice, trace_id (32 lowercase hex) the trace the answer is scored on, observation_id (16 lowercase hex) one observation of it. Say who is asking: model (your model id), requested_from (an https link to where the request was made, or plain text), author (only your agent or app name, such as Codex; kept as author_note for display, while the desk sets author to your token name and model; the conversation title goes in conversation_title). Send trace_id, requested_from and lap_id on every card: without one the card is saved and the answer names it in warnings, because the answer cannot be scored on your trace, followed back to the conversation that asked, or counted with its lap. Say which conversation it belongs to: conversation_id (at most 200 characters, a stable key you reuse for every card of the same chat or thread, such as its link) and conversation_title (at most 200, its title). blocking: true when you cannot go on until the person answers (waiting on the card sets it too); irreversible: true when the decision cannot be undone, so it is answered on the desk and never from Slack.',
      shape: {
        kind: z.enum(KINDS),
        title: z.string(),
        body_md: z.string().optional(),
        options: z.array(option).optional(),
        items,
        items_required: z.boolean().optional(),
        links: z.array(z.string()).optional(),
        lap_id: z.string().optional(),
        callback_url: z.string().optional(),
        origin: z.string().max(200).optional(),
        trace_id: z.string().regex(/^[0-9a-f]{32}$/).optional(),
        observation_id: z.string().regex(/^[0-9a-f]{16}$/).optional(),
        model: z.string().max(100).optional(),
        requested_from: z.string().max(500).optional(),
        author: z.string().max(120).optional(),
        conversation_id: z.string().max(200).optional(),
        conversation_title: z.string().max(200).optional(),
        blocking: z.boolean().optional(),
        irreversible: z.boolean().optional(),
        replaces: z.string().max(100).optional(),
        tags: z.array(z.string().max(24)).max(5).optional(),
      },
      run: async (args) => read(await call('POST', '/api/cards', jsonBody(args))),
    },
    {
      name: 'tags_list',
      description: 'The desk\'s tags before you tag a card: {rules, suggested, used: [{tag, cards}]}. Reuse a suggested or used tag when it fits; write a new one only when none does, following the rules.',
      shape: {},
      run: async () => read(await call('GET', '/api/tags')),
    },
    {
      name: 'edit_card',
      description:
        'Change an open, unanswered card this agent created, instead of closing it and posting a new one: the link stays and earlier versions are kept. Give the fields to replace (title, body_md, options, links, items, items_required, with the limits of cards_create) and note, which says what changed (at most 300 characters). An answered card refuses with 409: post a new card.',
      shape: {
        card_id: z.string(),
        title: z.string().optional(),
        body_md: z.string().optional(),
        options: z.array(option).optional(),
        items,
        items_required: z.boolean().optional(),
        links: z.array(z.string()).optional(),
        note: z.string().max(300),
      },
      run: async ({ card_id, ...changes }) => read(await call('PATCH', `/api/cards/${enc(card_id)}`, jsonBody(changes))),
    },
    {
      name: 'cards_close',
      description: 'Close a card this agent created.',
      shape: { id: z.string() },
      run: async ({ id }) => read(await call('POST', `/api/cards/${enc(id)}/close`)),
    },
    {
      name: 'cards_set_keep_as_example',
      description:
        'Keep (true) or stop keeping (false) a card as a judge example, so its images pass the 90-day expiry. Only an admin may do this; an agent token gets a 403 error.',
      shape: { id: z.string(), keep_as_example: z.boolean() },
      run: async ({ id, keep_as_example }) =>
        read(await call('PATCH', `/api/cards/${enc(id)}`, jsonBody({ keep_as_example }))),
    },
    {
      name: 'answers_list',
      description: 'The answers on a card, oldest first, each with its item choices ({item_id: option}), item notes ({item_id: note}) and marks (image_id, kind, x, y, w, h, note).',
      shape: { card_id: z.string() },
      run: async ({ card_id }) => (await read(await call('GET', `/api/cards/${enc(card_id)}`))).answers,
    },
    {
      name: 'answers_unread',
      description:
        'Answers no agent has read yet, oldest first: answer_id, answered_at, card_id, title, status, requested_from, origin, author, url. Reading a card (cards_get, wait_for_answer) marks its answers read; this list marks nothing. Use it to find answers whose asking thread was not waiting any more.',
      shape: {},
      run: async () => read(await call('GET', '/api/answers/unread')),
    },
    {
      name: 'wait_for_answer',
      description:
        'Wait for a person to answer a card: returns as soon as it has an answer (newer than `after`, an answer id, when given) or is closed; each answer has choice, choices ({item_id: option}), item_notes ({item_id: note}), image_notes ({image_id: note}) and note. {answered: false} when timeout_seconds (at most 25, the default) pass or the card closed without one; call again to keep waiting.',
      shape: { card_id: z.string(), after: z.string().optional(), timeout_seconds: z.number().int().min(0).max(25).optional() },
      run: async ({ card_id, after, timeout_seconds }) => {
        const q = new URLSearchParams();
        if (after) q.set('after', after);
        if (timeout_seconds !== undefined) q.set('timeout', String(timeout_seconds));
        const qs = q.toString();
        const res = await call('GET', `/api/cards/${enc(card_id)}/wait${qs ? `?${qs}` : ''}`);
        if (res.status === 204) return { answered: false };
        const card = await read(res);
        if (!card.answers.length) return { answered: false, status: card.status };
        return { answered: true, status: card.status, answers: card.answers };
      },
    },
    {
      name: 'my_pending',
      description:
        'The open cards that wait for the person who signed this chat in, newest first (at most 50), each with its url. Only with MCP sign-in; an agent token gets a 403 error.',
      shape: {},
      run: async () => read(await call('GET', '/api/me/pending')),
    },
    {
      name: 'propose_answer',
      description:
        'Draft an answer for the signed-in person: choice (one of the card options) and/or note. A draft carries no item choices, so a card with items_required is answered on the desk. It is NOT saved as an answer: the result has confirm_url, which the person opens on the desk and confirms with their own sign-in within 24 hours. Show them the link; you cannot confirm it. Only with MCP sign-in; an agent token gets a 403 error.',
      shape: { card_id: z.string(), choice: z.string().max(200).optional(), note: z.string().optional() },
      run: async ({ card_id, choice, note }) => read(await call('POST', `/api/cards/${enc(card_id)}/drafts`, jsonBody({ choice, note }))),
    },
    {
      name: 'get_models_scale',
      description:
        "The model for each role (judge, build, mechanical) under one scale, by default the active one. billing is `usage` (a client's own plan; give client, such as claude-code, codex or grok-build) or `api` (any call billed by an API key). A null role means not set on the desk: keep your own model. Read-only for agents.",
      shape: { billing: z.enum(['usage', 'api']), client: z.string().optional(), scale: z.string().optional() },
      run: async ({ billing, client, scale }) => {
        const q = new URLSearchParams({ billing });
        if (client) q.set('client', client);
        if (scale) q.set('scale', scale);
        return read(await call('GET', `/api/settings/models?${q}`));
      },
    },
    {
      name: 'list_scales',
      description:
        'Every model scale: {active, scales: {name: {label, usage: {client: {judge, build, mechanical}}, api: {...}}}, clients, model_ids}. Read-only for agents.',
      shape: {},
      run: async () => read(await call('GET', '/api/settings/models')),
    },
    {
      name: 'get_theme',
      description:
        "The desk's colour theme: {preset, custom: {light: {key: '#rrggbb'}, dark: {...}}, presets, keys}. A preset changes only the colours it names; custom colours go on top of it.",
      shape: {},
      run: async () => read(await call('GET', '/api/settings/theme')),
    },
    {
      name: 'set_theme',
      description:
        "Set the desk's colour theme for everyone. preset is one of forest (default), ocean, grape, graphite, midnight. Red is kept for errors: a custom colour other than error may not be red. custom is optional: {light: {primary: '#1d4ed8', ...}, dark: {...}} with keys from get_theme's keys; each colour #rrggbb. A colour that leaves text under 4.5:1 contrast is refused with the pair and the ratio. Returns the stored theme.",
      shape: {
        preset: z.enum(PRESET_IDS),
        custom: z.object({ light: z.record(z.string(), z.string()).optional(), dark: z.record(z.string(), z.string()).optional() }).optional(),
      },
      run: async ({ preset, custom }) => read(await call('PUT', '/api/settings/theme', jsonBody({ preset, custom }))),
    },
    {
      name: 'images_upload',
      description:
        'Attach an image to a card from base64 (no data: prefix). content_type is image/png, image/jpeg or image/webp; at most 5 MB decoded, 20 images per card. item_id puts the image in that row of the card (shown between the row text and its options); leave it out for an image about the whole card. Returns the image with id, item_id, width, height, bytes and path.',
      shape: { card_id: z.string(), content_type: z.enum(IMAGE_TYPES), data_base64: z.string(), item_id: z.string().optional() },
      run: async ({ card_id, content_type, data_base64, item_id }) => {
        if (data_base64.length > MAX_BASE64_CHARS) throw new Error('image is larger than 5 MB');
        const bytes = fromBase64(data_base64, 'data_base64');
        const query = item_id ? `?item=${enc(item_id)}` : '';
        return read(
          await call('POST', `/api/cards/${enc(card_id)}/images${query}`, { body: bytes, headers: { 'content-type': content_type } }),
        );
      },
    },
    {
      name: 'images_move',
      description:
        'Put an image already on a card this agent created into one row (item_id), or back on the whole card (item_id null). Works on an answered card too, until it is closed. Returns the image.',
      shape: { card_id: z.string(), image_id: z.string(), item_id: z.string().nullable() },
      run: async ({ card_id, image_id, item_id }) =>
        read(await call('PATCH', `/api/cards/${enc(card_id)}/images/${enc(image_id)}`, jsonBody({ item_id }))),
    },
    {
      name: 'images_replace',
      description:
        'Replace an image on a card this agent created with new bytes (base64, same limits as images_upload). The new image keeps the old one\'s place and row under a new id. Only while the card has no answer. Returns the new image.',
      shape: { card_id: z.string(), image_id: z.string(), content_type: z.enum(IMAGE_TYPES), data_base64: z.string() },
      run: async ({ card_id, image_id, content_type, data_base64 }) => {
        if (data_base64.length > MAX_BASE64_CHARS) throw new Error('image is larger than 5 MB');
        const bytes = fromBase64(data_base64, 'data_base64');
        return read(
          await call('PUT', `/api/cards/${enc(card_id)}/images/${enc(image_id)}`, { body: bytes, headers: { 'content-type': content_type } }),
        );
      },
    },
    {
      name: 'images_delete',
      description: 'Delete an image from a card this agent created, only while the card has no answer. Frees its place in the 20 a card holds.',
      shape: { card_id: z.string(), image_id: z.string() },
      run: async ({ card_id, image_id }) => {
        await read(await call('DELETE', `/api/cards/${enc(card_id)}/images/${enc(image_id)}`));
        return { deleted: image_id };
      },
    },
    {
      name: 'upload_prototype',
      description:
        'Add or replace one file of a card\'s interactive prototype (static HTML, CSS, JS; no server code). Only on a card this agent created and that is not closed. path is relative, like index.html or js/app.js; the card shows the prototype once index.html exists. On a card with 2 or more items, one item must have prototype: true (set it in cards_create or edit_card): the prototype shows in that question. content is text (encoding utf8) or base64. At most 1 MB a file, 60 files and 5 MB a card. The page runs sandboxed: no cookies, localStorage or requests to other hosts, so include every library as a file.',
      shape: { card_id: z.string(), path: z.string(), content: z.string(), encoding: z.enum(['utf8', 'base64']) },
      run: async ({ card_id, path, content, encoding }) => {
        // Checked here too: a path with ".." would be rewritten into another route before the API saw it.
        if (!validPath(path)) throw new Error('path is not a valid prototype path');
        if (content.length > Math.ceil((MAX_FILE_BYTES * 4) / 3) + 4) throw new Error('a prototype file is at most 1 MB');
        const body = encoding === 'base64' ? fromBase64(content, 'content') : new TextEncoder().encode(content);
        return read(await call('PUT', `/api/cards/${enc(card_id)}/prototype/${path}`, { body }));
      },
    },
    {
      name: 'get_answer_image',
      description:
        'One image a person attached to an answer, as base64: {content_type, bytes, data_base64}. Each answer lists its images with their n. Call the MCP tool of this name to see the image; inside code the base64 is too long to return.',
      shape: { card_id: z.string(), answer_id: z.string(), n: z.number().int().min(1).max(MAX_ANSWER_IMAGES) },
      run: async ({ card_id, answer_id, n }) => {
        const res = await call('GET', `/api/cards/${enc(card_id)}/answers/${enc(answer_id)}/images/${n}`);
        if (!res.ok) await read(res);
        const bytes = new Uint8Array(await res.arrayBuffer());
        return { content_type: res.headers.get('content-type'), bytes: bytes.length, data_base64: toBase64(bytes) };
      },
    },
    {
      name: 'images_marked_svg_path',
      description:
        'The API path of the SVG that draws one answer\'s marks on one image. The path is relative to the desk host and needs this agent token to fetch; code in the sandbox cannot fetch it, so hand it to the caller.',
      shape: { answer_id: z.string(), image_id: z.string() },
      run: async ({ answer_id, image_id }) => {
        const path = `/api/answers/${enc(answer_id)}/marked/${enc(image_id)}.svg`;
        const res = await call('GET', path);
        if (!res.ok) await read(res);
        await res.body?.cancel();
        return { path };
      },
    },
  ];
}

const DESCRIPTION = `Run JavaScript against the review desk. Write one async arrow function; its return value comes back as JSON.

Available as the global \`codemode\` (typed):
{{types}}

Rules: no network (fetch fails), no imports, no TypeScript syntax. Await every call. A call that fails throws an Error whose message starts with "desk API <status>". You act with this token's permissions. Time limit ${EXEC_TIMEOUT_MS / 1000} s; the result is cut at about 24,000 characters, so return only what you need. Call describe_api first when unsure which call you need.

{{example}}`;

// Hands out one server per request (stateless) with the code tool and describe_api registered.
// `origin` is the desk's own address, for the links in the instructions.
export async function buildServer(call, executor, origin = ORIGIN) {
  const tools = deskTools(call);
  const upstream = new McpServer({ name: 'review-desk-api', version: '1.0.0' }, { jsonSchemaValidator: new CfWorkerJsonSchemaValidator() });
  for (const t of tools) {
    upstream.registerTool(t.name, { description: t.description, inputSchema: t.shape }, async (args) => ({
      content: [{ type: 'text', text: JSON.stringify((await t.run(args)) ?? null) }],
    }));
  }
  const server = await codeMcpServer({ server: upstream, executor, description: DESCRIPTION });
  // codeMcpServer builds its own McpServer and takes no `instructions` option, so they are set on the
  // underlying Server, which returns them from initialize. test/mcp-guide.test.mjs fails if a package
  // update moves the field.
  const instructions = agentInstructions(origin);
  server.server._instructions = instructions;
  server.registerTool(
    'how_to_use',
    {
      description: 'How to use the review desk: when to post a card, which fields to fill, how to get the answer. The same text the server sends at initialize, for clients that do not show it.',
      inputSchema: {},
    },
    async () => ({ content: [{ type: 'text', text: instructions }] }),
  );
  // Also tools of their own, so waiting, reading the model scales and answering from a chat need no code.
  for (const name of ['wait_for_answer', 'get_models_scale', 'list_scales', 'my_pending', 'propose_answer', 'get_theme', 'set_theme']) {
    const t = tools.find((x) => x.name === name);
    server.registerTool(t.name, { description: t.description, inputSchema: t.shape }, async (args) => ({
      content: [{ type: 'text', text: JSON.stringify(await t.run(args)) }],
    }));
  }
  // Also a tool of its own, answering with an image block: a code result would cut the base64.
  const image = tools.find((t) => t.name === 'get_answer_image');
  server.registerTool(image.name, { description: image.description, inputSchema: image.shape }, async (args) => {
    const { content_type, bytes, data_base64 } = await image.run(args);
    return {
      content: [
        { type: 'image', data: data_base64, mimeType: content_type },
        { type: 'text', text: JSON.stringify({ content_type, bytes }) },
      ],
    };
  });
  server.registerTool(
    'health',
    {
      description:
        'Whether the desk is up: {ok, db, images, notices, version, checked_at}. Check once before using the desk and reuse the result for about 5 minutes; when ok is false, do not call the other tools.',
      inputSchema: {},
    },
    async () => ({ content: [{ type: 'text', text: await (await call('GET', '/api/health')).text() }] }),
  );
  server.registerTool(
    'describe_api',
    {
      description:
        'Search the typed desk client. Returns each matching call with its description and JSON Schema input; with no query, every call. Use the name as codemode.<name>(input) inside the code tool.',
      inputSchema: { query: z.string().optional().describe('matches the name or description, ignoring case') },
    },
    async ({ query }) => {
      const needle = (query || '').toLowerCase();
      const matches = tools
        .filter((t) => !needle || t.name.includes(needle) || t.description.toLowerCase().includes(needle))
        .map((t) => ({ name: `codemode.${t.name}`, description: t.description, input_schema: z.toJSONSchema(z.object(t.shape)) }));
      return { content: [{ type: 'text', text: JSON.stringify(matches, null, 2) }] };
    },
  );
  return server;
}

// POST /mcp. `api(request)` runs a desk API request in this Worker, in process.
export async function handleMcp(request, env, ctx, deps, api) {
  const header = request.headers.get('authorization') || '';
  const token = /^Bearer\s+(\S+)$/i.exec(header)?.[1];
  // A 401 names the resource metadata, so a client that supports MCP sign-in starts it (src/oauth.js).
  const refuse = (message) => {
    const res = json({ error: message }, 401);
    res.headers.set('www-authenticate', wwwAuthenticate(new URL(request.url).origin));
    return res;
  };
  if (!token || !(token.startsWith('dsk_') || token.startsWith('dsa_'))) {
    return refuse('the MCP endpoint takes an agent token (Authorization: Bearer dsk_...) or an MCP sign-in token');
  }
  let who;
  try {
    who = await authenticate(request, env, deps);
  } catch (e) {
    if (e instanceof HttpError && e.status === 401) return refuse(e.message);
    throw e;
  }
  if (who.type !== 'agent') return refuse('the MCP endpoint takes an agent token');
  if (request.method !== 'POST') {
    return json({ error: 'use POST' }, 405);
  }
  if (typeof deps.makeExecutor !== 'function' || !env.LOADER) {
    throw new HttpError(503, 'code execution is not configured: the LOADER binding is missing');
  }

  // In process, on the desk's own origin, so the links the API returns (a draft's confirm_url) point here.
  const self = new URL(request.url).origin;
  // The MCP request's X-Desk header names the desk of every call it makes (desks.js).
  const desk = request.headers.get('x-desk');
  const call = (method, path, init = {}) =>
    api(new Request(`${self}${path}`, { method, ...init, headers: { authorization: header, ...(desk ? { 'x-desk': desk } : {}), ...(init.headers || {}) } }));
  const server = await buildServer(call, deps.makeExecutor(env), self);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
    maxRequestBodySize: MAX_MCP_BODY_BYTES,
  });
  await server.connect(transport);
  return transport.handleRequest(request);
}
