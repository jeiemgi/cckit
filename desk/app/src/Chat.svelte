<script>
  // Chat with the deployment's agent (a Worker the desk binds as AGENT). The agent keeps the
  // conversations; this page lists them, shows one, and streams the reply to a new message.
  import { desk } from './lib/store.svelte.js';
  import { ago } from './lib/text.js';

  const SAMPLE_LIST = [{ id: 's1', title: 'Plan de la semana', updated_at: new Date().toISOString() }];
  const SAMPLE_MESSAGES = [
    { role: 'user', content: [{ type: 'text', text: '¿Qué issues de la mesa siguen abiertos?' }] },
    { role: 'assistant', content: [{ type: 'tool_use', name: 'issues_search' }, { type: 'text', text: 'Quedan tres abiertos: la pestaña Chat, el MCP de búsqueda y las builds en Vercel.' }] },
  ];

  let conversations = $state([]);
  let current = $state(null);
  let messages = $state([]);
  let draft = $state('');
  let busy = $state(false);
  let error = $state('');
  let budget = $state(null);
  let streaming = $state(null); // { text, tools: [] } while a reply arrives
  let logEl = $state();
  let fieldEl = $state();
  let failed = $state(''); // the message whose reply failed, for «Reintentar»
  const title = $derived(conversations.find((c) => c.id === current)?.title ?? 'Nueva conversación');
  const ASK = ['¿Qué espera mi decisión?', '¿Qué issues siguen abiertos?', 'Resume el plan de la semana'];

  const api = (path, init = {}) =>
    fetch(`/app/api/agent/${path}`, {
      credentials: 'same-origin',
      ...init,
      headers: { ...(init.body ? { 'content-type': 'application/json' } : {}), 'x-desk': desk.me.desk ?? '' },
    });

  const STOPS = {
    cap: 'Se llegó al tope de gasto',
    steps: 'La respuesta usó todos sus pasos',
    refusal: 'El modelo no quiso responder',
    error: 'El modelo falló',
  };
  const CAPS = { day: 'del día', month: 'del mes', person_day: 'tuyo del día', person_month: 'tuyo del mes' };
  const ERRORS = { no_provider: 'Las llaves del agente aún no están guardadas.', staff_only: 'Tu rol no puede usar el chat.' };

  async function fail(res) {
    const body = await res.json().catch(() => ({}));
    throw new Error(ERRORS[body.error] ?? `El agente contestó ${res.status}.`);
  }

  async function loadList() {
    if (desk.proto) { conversations = SAMPLE_LIST; return; }
    const res = await api('conversations');
    if (!res.ok) return fail(res);
    conversations = (await res.json()).conversations;
  }
  async function loadMe() {
    if (desk.proto) { budget = { left: 0.92 }; return; }
    const res = await api('me');
    if (res.ok) budget = (await res.json()).budget;
  }
  async function open(id) {
    error = '';
    current = id;
    if (desk.proto) { messages = SAMPLE_MESSAGES; return; }
    const res = await api(`conversations/${id}`);
    if (!res.ok) return fail(res).catch((e) => (error = e.message));
    messages = (await res.json()).messages;
  }
  function fresh() {
    current = null;
    messages = [];
    error = '';
    failed = '';
    fieldEl?.focus();
  }

  // The visible pieces of a stored message: its text, and a line per tool it called.
  const parts = (m) =>
    (typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content)
      .filter((b) => (b.type === 'text' && b.text?.trim()) || b.type === 'tool_use')
      .map((b) => (b.type === 'text' ? { text: b.text } : { tool: b.name }));
  // One entry per message with something to show; `first` marks the start of a run by the same author.
  const shown = $derived(messages.map((m) => ({ role: m.role, parts: parts(m) })).filter((m) => m.parts.length).map((m, i, all) => ({ ...m, first: all[i - 1]?.role !== m.role })));

  $effect(() => {
    void shown.length;
    void streaming?.text;
    logEl?.scrollTo({ top: logEl.scrollHeight });
  });

  async function send(e) {
    e?.preventDefault();
    const text = draft.trim();
    if (busy) return;
    if (!text) { fieldEl?.focus(); return; } // the button is never disabled: an empty press goes to the field
    busy = true;
    error = '';
    failed = '';
    try {
      if (desk.proto) {
        messages = [...messages, { role: 'user', content: [{ type: 'text', text }] }, { role: 'assistant', content: [{ type: 'text', text: 'Respuesta de ejemplo.' }] }];
        draft = '';
        return;
      }
      if (!current) {
        const res = await api('conversations', { method: 'POST', body: JSON.stringify({ title: text.slice(0, 80) }) });
        if (!res.ok) await fail(res);
        current = (await res.json()).conversation.id;
      }
      messages = [...messages, { role: 'user', content: [{ type: 'text', text }] }];
      draft = '';
      streaming = { text: '', tools: [], stop: '' };
      const res = await api(`conversations/${current}/messages`, { method: 'POST', body: JSON.stringify({ text }) });
      if (!res.ok || !res.body) await fail(res);
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        const events = buffer.split('\n\n');
        buffer = events.pop() ?? '';
        for (const raw of events) {
          if (!raw.startsWith('data: ')) continue;
          const ev = JSON.parse(raw.slice(6));
          if (ev.type === 'text') streaming.text += ev.delta;
          else if (ev.type === 'tool') streaming.tools = [...streaming.tools, ev.name];
          else if (ev.type === 'stopped') streaming.stop = `${STOPS[ev.reason] ?? 'Se detuvo'}${ev.reason === 'cap' && CAPS[ev.detail] ? ` ${CAPS[ev.detail]}` : ''}.`;
          else if (ev.type === 'done') budget = { ...(budget ?? {}), left: ev.left_usd };
        }
      }
      if (streaming.stop) error = streaming.stop;
      streaming = null;
      await open(current);
      await loadList();
    } catch (err) {
      error = err.message;
      failed = text;
      streaming = null;
    } finally {
      busy = false;
    }
  }
  // Enter sends; Shift+Enter breaks the line (and so does Enter while composing an accent or a character).
  function onKey(e) {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) send(e);
  }
  function retry() {
    // The failed message is already in the log when the conversation kept it; send it again as typed.
    draft = failed;
    send();
  }
  function ask(text) {
    draft = text;
    send();
  }

  Promise.all([loadList(), loadMe()]).catch((e) => (error = e.message));
</script>

<div class="chat-page">
  <nav class="chat-side" aria-label="Conversaciones">
    <button type="button" class="btn btn-sm btn-outline chat-new" onclick={fresh}><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>Nueva conversación</button>
    <ul class="chat-list">
      {#each conversations as c (c.id)}
        <li><button type="button" class="chat-conv" aria-current={c.id === current ? 'true' : undefined} onclick={() => open(c.id)}><span class="chat-conv-title">{c.title}</span>{#if c.updated_at}<time datetime={c.updated_at}>{ago(c.updated_at)}</time>{/if}</button></li>
      {:else}
        <li class="chat-none">Aún no hay conversaciones.</li>
      {/each}
    </ul>
    {#if budget}<p class="chat-budget">Disponible: US${Number(budget.left ?? 0).toFixed(2)}</p>{/if}
  </nav>
  <section class="chat-main" aria-label="Conversación">
    <header class="chat-head">
      <h2>{title}</h2>
      {#if conversations.length}
        <select class="select select-sm chat-pick" aria-label="Conversación" value={current ?? ''} onchange={(e) => (e.currentTarget.value ? open(e.currentTarget.value) : fresh())}>
          <option value="">Nueva conversación</option>
          {#each conversations as c (c.id)}<option value={c.id}>{c.title}</option>{/each}
        </select>
      {/if}
    </header>
    <div class="chat-log" bind:this={logEl} aria-live="polite">
      {#if !shown.length && !streaming}
        <div class="chat-start-here">
          <h3>¿En qué te ayudo?</h3>
          <p>El agente lee el repositorio y los issues, y te pregunta en la mesa lo que tú decides.</p>
          <div class="chat-asks">{#each ASK as a}<button type="button" class="btn btn-sm btn-outline" onclick={() => ask(a)}>{a}</button>{/each}</div>
        </div>
      {/if}
      {#each shown as m, i (i)}
        <div class="msg {m.role === 'user' ? 'msg-me' : 'msg-agent'}" class:msg-first={m.first}>
          {#if m.first}<span class="msg-who">{m.role === 'user' ? 'Tú' : 'Agente'}</span>{/if}
          <div class="msg-body">
            {#if m.parts.some((p) => p.tool)}<p class="msg-tools"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 6a4 4 0 0 0 5 5l-9 9-3-3 9-9a4 4 0 0 0-2-2z" /></svg>Consultó {m.parts.filter((p) => p.tool).map((p) => p.tool).join(', ')}</p>{/if}
            {#each m.parts.filter((p) => !p.tool) as p}<p class="chat-text">{p.text}</p>{/each}
          </div>
        </div>
      {/each}
      {#if streaming}
        <div class="msg msg-agent msg-first">
          <span class="msg-who">Agente</span>
          <div class="msg-body">
            {#if streaming.tools.length}<p class="msg-tools"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 6a4 4 0 0 0 5 5l-9 9-3-3 9-9a4 4 0 0 0-2-2z" /></svg>Consultando {streaming.tools.join(', ')}</p>{/if}
            {#if streaming.text}<p class="chat-text">{streaming.text}</p>{:else}<span class="loading loading-dots loading-sm" role="status" aria-label="El agente está escribiendo"></span>{/if}
          </div>
        </div>
      {/if}
    </div>
    {#if error}<div role="alert" class="alert alert-warning alert-soft chat-error"><span>{error}</span>{#if failed}<button type="button" class="btn btn-sm" onclick={retry}>Reintentar</button>{/if}</div>{/if}
    <form class="chat-form" onsubmit={send}>
      <div class="chat-box">
        <textarea rows="1" placeholder="Escribe un mensaje" bind:this={fieldEl} bind:value={draft} onkeydown={onKey} readonly={busy} aria-label="Mensaje" aria-describedby="chat-keys"></textarea>
        <button class="btn btn-primary btn-square btn-sm" type="submit" aria-label={busy ? 'Enviando' : 'Enviar'} title={busy ? 'Enviando…' : 'Enviar'}>{#if busy}<span class="loading loading-spinner loading-xs"></span>{:else}<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7" /></svg>{/if}</button>
      </div>
      <p id="chat-keys" class="chat-keys">Enter envía · Mayús + Enter hace un salto de línea</p>
    </form>
  </section>
</div>
