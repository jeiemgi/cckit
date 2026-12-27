<script>
  import { desk, sentOn, pendingOf, roundsBefore, draftOf, setDraft, isDirty, send, sendAll, simulateNewRound, inbox, go } from './lib/store.svelte.js';
  import { md, ago, plural, place } from './lib/text.js';

  let { card } = $props();
  const sent = $derived(sentOn(card));
  const left = $derived(pendingOf(card));
  const dirty = $derived(card.items.filter((it) => isDirty(card, it.id)));
  const steps = $derived(card.items.length + 1); // every question, then "Revisa y envía"
  const firstPending = card.items.findIndex((it) => !sentOn(card)[it.id]?.choice && !sentOn(card)[it.id]?.note);
  let step = $state(firstPending < 0 ? card.items.length : firstPending);
  let error = $state('');
  $effect(() => { step; document.querySelector('.read')?.scrollTo(0, 0); scrollTo(0, 0); });
  const item = $derived(card.items[step]);
  const older = $derived(roundsBefore(card));
  const queue = $derived(inbox());
  const at = $derived(queue.findIndex((c) => c.id === card.id));
  const sending = (id) => desk.sending[`${card.id}/${id}`];
  const mark = (it) => (isDirty(card, it.id) ? 'draft' : sent[it.id]?.choice || sent[it.id]?.note ? 'done' : 'todo');

  async function sendOne(id) {
    error = '';
    try { await send(card, [id]); if (step < card.items.length) step += 1; }
    catch (e) { error = `No se envió (${e.message}). Tu respuesta sigue guardada aquí; intenta de nuevo.`; }
  }
  async function sendEverything() {
    error = '';
    try { await sendAll(card); step = card.items.length; }
    catch (e) { error = `No se envió (${e.message}). Tus respuestas siguen guardadas aquí; intenta de nuevo.`; }
  }
</script>

<article class="card" aria-labelledby="card-title">
  <header class="hero">
   <div class="hero-in">
    <div class="hero-bar">
      <a class="icon-btn back" href="#/" aria-label="Volver a la bandeja" title="Volver a la bandeja"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg></a>
      <span class="hero-from">{place(card)} · {ago(card.created_at)}</span>
      {#if at >= 0}
        <span class="hero-nav">
          <button class="icon-btn" disabled={at <= 0} aria-label="Tarjeta anterior" title="Tarjeta anterior" onclick={() => go('c', queue[at - 1].id)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 15l6-6 6 6" /></svg></button>
          <button class="icon-btn" disabled={at >= queue.length - 1} aria-label="Tarjeta siguiente" title="Tarjeta siguiente" onclick={() => go('c', queue[at + 1].id)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg></button>
        </span>
      {/if}
    </div>
    <h2 id="card-title">{card.title}</h2>
    <ol class="progress" aria-label="Avance">
      {#each card.items as it, i}
        <li><button class="seg {mark(it)}" aria-current={i === step ? 'step' : undefined} aria-label="Pregunta {i + 1}: {it.label} ({mark(it) === 'done' ? 'contestada' : mark(it) === 'draft' ? 'sin enviar' : 'pendiente'})" title={it.label} onclick={() => (step = i)}></button></li>
      {/each}
      <li><button class="seg review" aria-current={step === card.items.length ? 'step' : undefined} aria-label="Revisa y envía" title="Revisa y envía" onclick={() => (step = card.items.length)}></button></li>
    </ol>
   </div>
  </header>

  <div class="col">
    {#if desk.arrived}
      <div class="banner" role="status">
        <p><strong>Llegó la ronda {desk.arrived.to}.</strong> Reemplaza a la {desk.arrived.from}, que ya no necesitas contestar. Tus borradores pasaron a esta ronda donde la pregunta sigue igual.</p>
        <button class="btn ghost" onclick={() => (desk.arrived = null)}>Entendido</button>
      </div>
    {/if}

    <p class="ask">
      {#if left.length}<strong>{card.items.length === 1 ? 'Te toca contestar.' : `Te ${left.length === 1 ? 'falta' : 'faltan'} ${left.length} de ${card.items.length}.`}</strong>{:else}<strong>Ya contestaste todo.</strong>{/if}
    </p>
    {#if card.why_html !== undefined}{#if card.why_html}<div class="body why">{@html card.why_html}</div>{/if}{:else if card.why}<p class="why">{card.why}</p>{/if}
    {#if card.prototype}<p><a class="btn ghost" href={card.prototype} target="_blank" rel="noopener">Abrir el prototipo</a></p>{/if}

    {#if item}
      {@const d = draftOf(card, item.id)}
      {@const s = sent[item.id] || {}}
      <section class="q" aria-labelledby="q-{item.id}">
        <p class="q-count">Pregunta {step + 1} de {card.items.length}
          {#if s.choice && !isDirty(card, item.id)}<span class="ok">· Enviada {ago(s.at)}</span>{/if}
          {#if isDirty(card, item.id)}<span class="draft">· Sin enviar</span>{/if}
        </p>
        <h3 id="q-{item.id}">{item.label}</h3>
        {#if item.body_html}<div class="body">{@html item.body_html}</div>{:else if item.body}<div class="body">{@html md(item.body)}</div>{/if}
        <fieldset class="opts">
          <legend class="sr">Elige una opción</legend>
          {#each item.options as o}
            {@const chosen = (d.choice ?? s.choice) === o.label}
            <label class="opt" class:chosen>
              <input type="radio" name="opt-{item.id}" value={o.label} checked={chosen} onchange={() => setDraft(card, item.id, { choice: o.label })} />
              <span class="opt-main">
                <span class="opt-label">{o.label}</span>
                {#if o.detail}<span class="opt-detail">{o.detail}</span>{/if}
                {#if o.pros.length || o.cons.length}
                  <ul class="points">
                    {#each o.pros as p}<li class="pro"><svg viewBox="0 0 24 24" aria-label="A favor"><path d="M12 5v14M5 12h14" /></svg>{p}</li>{/each}
                    {#each o.cons as c}<li class="con"><svg viewBox="0 0 24 24" aria-label="En contra"><path d="M5 12h14" /></svg>{c}</li>{/each}
                  </ul>
                {/if}
              </span>
            </label>
          {/each}
        </fieldset>
        <label class="note"><span>Nota (opcional)</span>
          <textarea rows="2" value={d.note ?? s.note ?? ''} oninput={(e) => setDraft(card, item.id, { note: e.currentTarget.value })} placeholder="Qué cambiarías, o por qué"></textarea>
        </label>
        <button class="btn primary" disabled={!isDirty(card, item.id) || sending(item.id)} onclick={() => sendOne(item.id)}>
          {sending(item.id) ? 'Enviando…' : item.final ? 'Enviar decisión' : 'Enviar esta respuesta'}
        </button>
      </section>
    {:else}
      <section class="q" aria-labelledby="q-review">
        <h3 id="q-review">Revisa y envía</h3>
        <ul class="review">
          {#each card.items as it, i}
            {@const d = draftOf(card, it.id)}
            {@const s = sent[it.id] || {}}
            <li class={mark(it)}>
              <span class="r-mark" aria-hidden="true">{mark(it) === 'done' ? '✓' : mark(it) === 'draft' ? '•' : '○'}</span>
              <span class="r-text"><strong>{it.label}</strong>
                <span>{d.choice ?? s.choice ?? 'Sin contestar'}{#if d.note ?? s.note}{' · '}“{d.note ?? s.note}”{/if}{#if mark(it) === 'draft'} · sin enviar{/if}</span>
              </span>
              <button class="btn ghost" onclick={() => (step = i)}>Cambiar</button>
            </li>
          {/each}
        </ul>
      </section>
    {/if}

    {#if error}<p class="error" role="alert">{error}</p>{/if}

    {#if older.length}
      <details class="older">
        <summary>{plural(older.length, 'ronda anterior', 'rondas anteriores')} · ya no se contestan</summary>
        {#each older as r}
          {@const rs = sentOn(r)}
          <div class="round">
            <p><strong>Ronda {r.round}</strong> · {ago(r.created_at)}</p>
            <ul>
              {#each r.items.filter((it) => rs[it.id]) as it}<li>{it.label}: {rs[it.id].choice ?? '—'}{#if rs[it.id].note} · “{rs[it.id].note}”{/if}</li>{:else}<li>Sin respuestas.</li>{/each}
            </ul>
          </div>
        {/each}
      </details>
    {/if}

    {#if desk.proto && card.topic === 'game'}
      <p class="proto-test"><button class="btn ghost" onclick={() => simulateNewRound(card)}>Prueba: llega una ronda nueva mientras contestas</button></p>
    {/if}
  </div>

  <footer class="bar">
    <div class="bar-in">
      <button class="btn" disabled={step === 0} onclick={() => (step -= 1)}>Atrás</button>
      {#if dirty.length}
        <button class="btn primary grow" onclick={sendEverything}>Enviar todo ({dirty.length})</button>
      {:else}
        <button class="btn grow" disabled={step >= steps - 1} onclick={() => (step += 1)}>Siguiente</button>
      {/if}
    </div>
  </footer>
</article>
