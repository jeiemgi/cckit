<script>
  // Chat with the deployment's agent (a Worker the desk binds as AGENT). The agent keeps the
  // conversations; this page lists them, shows one, and streams the reply to a new message.
  import { desk } from './lib/store.svelte.js';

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
  }

  // The visible pieces of a stored message: its text, and a line per tool it called.
  const parts = (m) =>
    (typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content)
      .filter((b) => (b.type === 'text' && b.text?.trim()) || b.type === 'tool_use')
      .map((b) => (b.type === 'text' ? { text: b.text } : { tool: b.name }));
  const shown = $derived(messages.map((m) => ({ role: m.role, parts: parts(m) })).filter((m) => m.parts.length));

  $effect(() => {
    void shown.length;
    void streaming?.text;
    logEl?.scrollTo({ top: logEl.scrollHeight });
  });

  async function send(e) {
    e.preventDefault();
    const text = draft.trim();
    if (!text || busy) return;
    busy = true;
    error = '';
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
      streaming = null;
    } finally {
      busy = false;
    }
  }
  function onKey(e) {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) send(e);
  }

  Promise.all([loadList(), loadMe()]).catch((e) => (error = e.message));
</script>

<div class="chat-page">
  <nav class="chat-side" aria-label="Conversaciones">
    <button type="button" class="btn btn-sm btn-primary" onclick={fresh}>Nueva conversación</button>
    <ul class="menu w-full p-0">
      {#each conversations as c (c.id)}
        <li><button type="button" class:menu-active={c.id === current} onclick={() => open(c.id)}>{c.title}</button></li>
      {/each}
    </ul>
    {#if budget}<p class="meta">Puedes gastar US${Number(budget.left ?? 0).toFixed(2)} más</p>{/if}
  </nav>
  <section class="chat-main" aria-label="Conversación">
    <div class="chat-log" bind:this={logEl} aria-live="polite">
      {#if !shown.length && !streaming}<p class="empty">Pregunta por el plan, un issue o lo que sigue. El agente lee el repositorio y los issues, y te pregunta en la mesa lo que tú decides.</p>{/if}
      {#each shown as m, i (i)}
        <div class="chat {m.role === 'user' ? 'chat-end' : 'chat-start'}">
          <div class="chat-bubble {m.role === 'user' ? 'chat-bubble-primary' : ''}">
            {#each m.parts as p}
              {#if p.tool}<span class="badge badge-sm badge-ghost">{p.tool}</span>{:else}<p class="chat-text">{p.text}</p>{/if}
            {/each}
          </div>
        </div>
      {/each}
      {#if streaming}
        <div class="chat chat-start">
          <div class="chat-bubble">
            {#each streaming.tools as t}<span class="badge badge-sm badge-ghost">{t}</span>{/each}
            {#if streaming.text}<p class="chat-text">{streaming.text}</p>{:else}<span class="loading loading-dots loading-sm" aria-label="Pensando"></span>{/if}
          </div>
        </div>
      {/if}
    </div>
    {#if error}<div role="alert" class="alert alert-warning">{error}</div>{/if}
    <form class="chat-form" onsubmit={send}>
      <textarea class="textarea w-full" rows="3" placeholder="Escribe tu mensaje (Ctrl+Enter envía)" bind:value={draft} onkeydown={onKey} disabled={busy} aria-label="Mensaje"></textarea>
      <button class="btn btn-primary" type="submit" disabled={busy || !draft.trim()}>{busy ? 'Enviando…' : 'Enviar'}</button>
    </form>
  </section>
</div>
