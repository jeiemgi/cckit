<script>
  import Tags from './Tags.svelte';
  import DeskBadge from './DeskBadge.svelte';
  import Lightbox from './Lightbox.svelte';
  import Prototype from './Prototype.svelte';
  import Sizes from './Sizes.svelte';
  import ShotBar from './ShotBar.svelte';
  import Postpone from './Postpone.svelte';
  import Annotate from './Annotate.svelte';
  import { groupImages, groupVars, imageVars } from './lib/images.js';
  import { desk, sentOn, annotatedSent, annotatedDraft, pendingOf, roundsBefore, draftOf, setDraft, isDirty, sendAll, simulateNewRound, inbox, go, cardNoteOf, setCardNote, noteDirty, sentNote, decideDraft, loadVersion, toSend, visualOf, filesOf, setFiles, MAX_FILES, openImage, sentMarks, notify } from './lib/store.svelte.js';
  import { md, ago, plural, place, withComment } from './lib/text.js';
  import SelectComment from './SelectComment.svelte';

  let { card } = $props();
  // Step 0 is the summary, 1..n the questions, n + 1 the send step. Only a card with more than
  // SUMMARY_FROM questions has a summary: a shorter one opens on its first unanswered question. A card
  // with one question is one screen, which also sends (the maintainer, 2026-12-31).
  const SUMMARY_FROM = 3;
  const hasSummary = $derived(card.items.length > SUMMARY_FROM);
  const single = $derived(card.items.length === 1);
  const last = $derived(single ? 1 : card.items.length + 1);
  const sent = $derived(sentOn(card));
  const left = $derived(pendingOf(card));
  const dirty = $derived(card.items.filter((it) => isDirty(card, it.id)));
  const count = $derived(toSend(card));
  const withNote = $derived(!(card.items.length === 1 && card.items[0].id === '_'));
  const lastEdit = $derived(card.edits?.at(-1));
  let earlier = $state(null);
  let earlierError = $state('');
  async function showEarlier() {
    earlierError = '';
    try { earlier = await loadVersion(card, lastEdit.version); } catch (e) { earlierError = `No se pudo abrir (${e.message}).`; }
  }
  let draftBusy = $state('');
  async function onDraft(d, action) {
    error = '';
    draftBusy = d.id;
    try { await decideDraft(card, d, action); } catch (e) { error = `No se pudo ${action === 'confirm' ? 'confirmar' : 'descartar'} (${e.message}).`; } finally { draftBusy = ''; }
  }
  // An address that opens on an image starts at that image's question, so closing it lands there.
  function firstStep() {
    const linked = desk.lightbox?.cardId === card.id && card.images?.find((im) => im.id === desk.lightbox.imageId);
    if (linked) return card.items.findIndex((it) => imagesOf(it).includes(linked)) + 1;
    return hasSummary ? 0 : walk[0];
  }
  // A picture sits in its question. With one question every picture is that question's; with several, one
  // that names no question is about the whole card and stays in the summary.
  const imagesOf = (it) => (card.images || []).filter((im) => im.item_id === it.id || card.items.length === 1);
  const shared = $derived(card.items.length === 1 ? [] : (card.images || []).filter((im) => !card.items.some((it) => it.id === im.item_id)));
  // The prototype is never in the summary: it opens in its question, the first one when none is named.
  const protoItem = $derived(card.prototype ? (card.prototype_item ?? card.items[0]?.id) : null);
  const holds = (it) => [protoItem === it.id && 'Prototipo', imagesOf(it).length && plural(imagesOf(it).length, 'imagen', 'imágenes')].filter(Boolean).join(' · ');
  const mark = (it) => (isDirty(card, it.id) || annotatedDraft(card, it.id) ? 'draft' : sent[it.id]?.choice || sent[it.id]?.note || annotatedSent(card, it.id) ? 'done' : 'todo');
  // «Empezar», «Siguiente» and «Atrás» walk the questions nobody had answered when the card was opened,
  // not all of them; with none left they walk every question. Read once, so a question answered on the
  // way is still a stop on the way back.
  const walk = (() => {
    const todo = card.items.flatMap((it, i) => (mark(it) === 'todo' ? [i + 1] : []));
    return todo.length ? todo : card.items.map((_, i) => i + 1);
  })();
  const nextStep = (from) => walk.find((s) => s > from) ?? last;
  const prevStep = (from) => walk.findLast((s) => s < from) ?? (hasSummary && from > 0 ? 0 : null);
  let step = $state(firstStep());
  let error = $state('');
  let sending = $state(false);
  $effect(() => { step; document.querySelector('.read')?.scrollTo(0, 0); scrollTo(0, 0); });
  const item = $derived(step >= 1 && step <= card.items.length ? card.items[step - 1] : null);
  const back = $derived(prevStep(step));
  const closeHref = $derived(desk.list === 'inbox' ? '#/' : `#/${desk.list}`);
  // What the summary says about the whole card. A card with no summary shows it in its questions.
  const hasContext = $derived(Boolean(card.irreversible || card.blocking || card.drafts?.length || lastEdit || card.why_html || card.why || card.links?.length || shared.length));
  const older = $derived(roundsBefore(card));
  const queue = $derived(inbox());
  const at = $derived(queue.findIndex((c) => c.id === card.id));
  const current = (it) => ({ choice: draftOf(card, it.id).choice ?? sent[it.id]?.choice, note: draftOf(card, it.id).note ?? sent[it.id]?.note });
  // A comment on selected text joins the note it belongs to: the question's own note, or, for the text
  // of a card with several questions, the note for the whole card. It is sent with the answer.
  function commentOn(item, quote, comment) {
    const it = item ?? (card.items.length === 1 ? card.items[0] : null);
    if (it) setDraft(card, it.id, { note: withComment(current(it).note, quote, comment) });
    else setCardNote(card, withComment(cardNoteOf(card) ?? sentNote(card), quote, comment));
    notify('Comentario guardado. Se envía con tu respuesta.');
  }
  // The page marks the first option as recommended, so a label that says it too would say it twice.
  const optName = (label) => label?.replace(/\s*\((recomendad[oa]|recommended)\)\s*$/i, '');
  const recommended = (it) => optName(it.options[0]?.label);
  const newMarks = (im) => visualOf(card).marks.filter((m) => m.image_id === im.id).length;
  const visual = $derived(visualOf(card));
  const files = $derived(filesOf(card));
  const previews = $derived(files.map((f) => URL.createObjectURL(f)));
  const attachedBefore = $derived((card.answers || []).flatMap((a) => a.attached || []));
  let fileError = $state('');
  // The attached image open in the full-screen editor, where the person marks it and writes notes.
  let editing = $state(null);
  // Images come from the file picker, from a drop anywhere on the open card, at any step, or from a
  // paste. A dropped or pasted image opens in the editor at once; `say` also shows a refusal as a toast,
  // since the attach box may be on another step.
  function takeFiles(list, { edit = false, say = false } = {}) {
    fileError = '';
    const all = [...list];
    const chosen = all.filter((f) => /^image\/(png|jpeg|webp|gif)$/.test(f.type));
    if (all.length && !chosen.length) fileError = 'Solo se adjuntan imágenes PNG, JPEG, WebP o GIF.';
    if (chosen.some((f) => f.size > 5 * 1024 * 1024)) fileError = 'Cada imagen puede pesar hasta 5 MB.';
    const fit = chosen.filter((f) => f.size <= 5 * 1024 * 1024);
    const next = [...files, ...fit];
    if (next.length > MAX_FILES) fileError = `Puedes adjuntar hasta ${MAX_FILES} imágenes.`;
    setFiles(card, next.slice(0, MAX_FILES));
    const added = fit.find((f) => next.indexOf(f) < MAX_FILES);
    if (edit && added) editing = added;
    if (say && fileError) notify(fileError, 'error');
  }
  function addFiles(e) {
    takeFiles(e.currentTarget.files);
    e.currentTarget.value = '';
  }
  // Dragging a file over the page shows where it lands; the drop is taken wherever it falls.
  let dropping = $state(false);
  let dropTimer;
  const carriesFiles = (e) => card.status === 'open' && [...(e.dataTransfer?.types ?? [])].includes('Files');
  function dragOver(e) {
    if (!carriesFiles(e)) return;
    e.preventDefault();
    dropping = true;
    clearTimeout(dropTimer);
    dropTimer = setTimeout(() => (dropping = false), 600); // a drag that left the window without a leave event
  }
  function dragOut(e) { if (!e.relatedTarget) { clearTimeout(dropTimer); dropping = false; } }
  function drop(e) {
    if (!carriesFiles(e)) return;
    e.preventDefault();
    clearTimeout(dropTimer);
    dropping = false;
    takeFiles(e.dataTransfer.files, { edit: true, say: true });
  }
  function paste(e) {
    const pasted = [...(e.clipboardData?.files ?? [])];
    if (card.status !== 'open' || editing || !pasted.some((f) => f.type.startsWith('image/'))) return;
    e.preventDefault();
    takeFiles(pasted, { edit: true, say: true });
  }
  const veil = (el) => { el.showPopover?.(); };

  // "Aprobar todo": every row nobody answered yet takes its recommended option (agents list it first),
  // then the send step shows the result. Nothing is sent until "Enviar decisiones".
  function approveAll() {
    // A row the person marked on its images is their feedback: approving the rest never picks an option for it.
    for (const it of card.items) if (!current(it).choice && !annotatedDraft(card, it.id) && !annotatedSent(card, it.id) && recommended(it)) setDraft(card, it.id, { choice: recommended(it) });
    step = last;
  }
  async function sendDecisions() {
    error = '';
    if (!count) { error = 'Elige una opción, escribe una nota o marca una imagen antes de enviar.'; return; }
    sending = true;
    try {
      await sendAll(card);
      notify(single ? 'Decisión enviada.' : 'Decisiones enviadas.');
    }
    catch (e) { error = `No se envió (${e.message}). Tus decisiones siguen guardadas en este navegador; intenta de nuevo.`; }
    finally { sending = false; }
  }
  // A screen sent at two sizes shows one at a time: by the desktop image's id, whether the phone one shows.
  let phoneOf = $state({});
  // The card's description beside its title: its context when that is one short plain paragraph. Longer or
  // formatted context stays in the body.
  const lede = $derived.by(() => {
    const w = (card.why ?? '').trim();
    return w && w.length <= 280 && !/\n\s*\n|[`|#*_\[<]|^\s*[-\d]/m.test(w) ? w : '';
  });
</script>

{#snippet shot(im)}
  {@const fresh = newMarks(im)}
  {@const old = sentMarks(card, im.id).length}
  <figure class="shot" style={imageVars(im)}>
    <button id="shot-{im.id}" class="shot-btn" onclick={() => openImage(card, im)} aria-label="Abrir {im.alt}{card.status === 'open' ? ' para marcarla' : ''}">
      <span class="shot-frame"><ShotBar {im} /><img src={im.src} alt={im.alt} width={im.width} height={im.height} loading="lazy" /></span>
    </button>
    {#if fresh || old}<figcaption class="meta">{[fresh && `${fresh === 1 ? '1 marca' : `${fresh} marcas`} sin enviar`, old && `${old === 1 ? '1 marca enviada' : `${old} marcas enviadas`}`].filter(Boolean).join(' · ')}</figcaption>{/if}
  </figure>
{/snippet}
{#snippet shots(images)}
  {#each groupImages(images) as g}
    {@const im = phoneOf[g[0].id] ? g[1] : g[0]}
    {#if g.length === 2}<div class="shots-size"><Sizes phone={!!phoneOf[g[0].id]} onpick={(v) => (phoneOf[g[0].id] = v)} /></div>{/if}
    <div class="shots" style={groupVars([im])}>{@render shot(im)}</div>
  {/each}
{/snippet}

{#snippet points(pros, cons)}
  {#if pros.length || cons.length}
    <ul class="points">
      {#each pros as p}<li class="pro"><svg viewBox="0 0 24 24" aria-label="A favor"><path d="M12 5v14M5 12h14" /></svg>{p}</li>{/each}
      {#each cons as c}<li class="con"><svg viewBox="0 0 24 24" aria-label="En contra"><path d="M5 12h14" /></svg>{c}</li>{/each}
    </ul>
  {/if}
{/snippet}

{#snippet context()}
  {#if card.irreversible || card.blocking}
    <p class="marks">
      {#if card.irreversible}<span class="badge badge-neutral">No se puede deshacer</span>{/if}
      {#if card.blocking}<span class="badge badge-warning">Un agente espera tu respuesta</span>{/if}
    </p>
  {/if}
  {#each card.drafts || [] as d (d.id)}
    <div class="drafted" role="group" aria-label="Respuesta redactada por {d.by}">
      <p><strong>{d.by} redactó una respuesta</strong> · {ago(d.at)}</p>
      <p class="drafted-answer">{d.choice ?? 'Sin opción'}{#if d.note}{' · '}“{d.note}”{/if}</p>
      {#if d.stale}<p class="hint">La tarjeta cambió después del borrador; revísala antes de confirmar.</p>{/if}
      <div class="drafted-actions">
        <button class="btn btn-primary" disabled={draftBusy === d.id} onclick={() => onDraft(d, 'confirm')}>Confirmar</button>
        <button class="btn" disabled={draftBusy === d.id} onclick={() => onDraft(d, 'discard')}>Descartar</button>
      </div>
    </div>
  {/each}
  {#if lastEdit}
    <div class="edited">
      <p><strong>El agente editó esta tarjeta</strong> · versión {lastEdit.version + 1}{#if lastEdit.note}: {lastEdit.note}{/if}</p>
      {#if earlier}
        <details open class="earlier">
          <summary>Versión {earlier.version}, como se preguntó antes</summary>
          <p><strong>{earlier.title}</strong></p>
          {#if earlier.why_html}<div class="body">{@html earlier.why_html}</div>{/if}
          <ul>{#each earlier.items as it}<li>{it.label}: {it.options.map((o) => o.label).join(' · ')}</li>{/each}</ul>
        </details>
      {:else}
        <button class="btn btn-ghost btn-sm" onclick={showEarlier}>Ver la versión anterior</button>
      {/if}
      {#if earlierError}<p class="error" role="alert">{earlierError}</p>{/if}
    </div>
  {/if}
  {#if !lede && (card.why_html ?? card.why)}<SelectComment enabled={card.status === 'open'} onadd={(q, t) => commentOn(null, q, t)}>{#if card.why_html !== undefined}<div class="body why">{@html card.why_html}</div>{:else}<p class="why">{card.why}</p>{/if}</SelectComment>{/if}
  {#if card.links?.length}
    <ul class="links" aria-label="Enlaces">
      {#each card.links as l}<li><a href={l} target="_blank" rel="noopener">{l.replace(/^https:\/\//, '')}</a></li>{/each}
    </ul>
  {/if}
  {@render shots(shared)}
{/snippet}

<!-- The note and the images of an answer, one block: the text, the attached thumbnails and the attach button
     share one bordered field. `text` is null where there is no note to write, only images. -->
{#snippet compose(label, text, withFiles)}
  <div class="compose-field">
    <span class="compose-label">{label}</span>
    <div class="compose">
      {#if text}<textarea class="compose-text" rows="2" aria-label={label} value={text.value} oninput={text.oninput} placeholder={text.placeholder}></textarea>{/if}
      {#if withFiles && card.status === 'open'}
        {#if files.length}
          <ul class="attached">
            {#each files as f, i}<li><button type="button" class="attached-open" onclick={() => (editing = f)} aria-label="Abrir la imagen adjunta {i + 1} para marcarla" title="Marcar y anotar"><img src={previews[i]} alt="Imagen adjunta {i + 1}" /></button><button type="button" class="attached-x" aria-label="Quitar la imagen adjunta {i + 1}" title="Quitar" onclick={() => setFiles(card, files.filter((x) => x !== f))}>×</button></li>{/each}
          </ul>
        {/if}
        <div class="compose-foot">
          {#if files.length < MAX_FILES}<label class="btn btn-ghost btn-sm compose-attach"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11l-8 8a5 5 0 0 1-7-7l8-8a3.500 3.500 0 0 1 5 5l-8 8a2 2 0 0 1-3-3l7-7" /></svg>Adjuntar imagen<input class="sr" type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple onchange={addFiles} /></label>{/if}
          <span class="compose-hint">{files.length}/{MAX_FILES} · También puedes soltar o pegar una imagen: se abre para marcarla.</span>
        </div>
      {/if}
    </div>
    {#if withFiles && fileError}<p class="error" role="alert">{fileError}</p>{/if}
  </div>
{/snippet}
{#snippet attachBox()}
  {#if visual.marks.length || Object.keys(visual.image_notes).length || visual.proto_notes.length}
    <p class="draft">Sin enviar también: {[visual.marks.length && `${visual.marks.length === 1 ? '1 marca' : `${visual.marks.length} marcas`} en imágenes`, Object.keys(visual.image_notes).length && `${Object.keys(visual.image_notes).length === 1 ? '1 nota' : `${Object.keys(visual.image_notes).length} notas`} de imagen`, visual.proto_notes.length && `${visual.proto_notes.length === 1 ? '1 nota' : `${visual.proto_notes.length} notas`} en el prototipo`].filter(Boolean).join(' · ')}.</p>
  {/if}
  {#if attachedBefore.length}
    <div class="field"><span>Imágenes que enviaste antes</span>
      <ul class="attached">{#each attachedBefore as a}<li><a href={a.src} target="_blank" rel="noopener"><img src={a.src} alt="Imagen enviada {a.n}" loading="lazy" /></a></li>{/each}</ul>
    </div>
  {/if}
{/snippet}

<article class="card-view" aria-labelledby="card-title">
  <header class="card-head">
    <div class="card-bar">
      <a class="btn btn-ghost btn-square back" href={closeHref} aria-label="Volver a la lista" title="Volver a la lista"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg></a>
      <span class="hero-from"><DeskBadge {card} /> {place(card)} · {ago(card.created_at)}</span>
      {#if at >= 0}
        <span class="hero-nav">
          <button class="btn btn-ghost btn-square" disabled={at <= 0} aria-label="Tarjeta anterior" title="Tarjeta anterior" onclick={() => go('c', queue[at - 1].id)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 15l6-6 6 6" /></svg></button>
          <button class="btn btn-ghost btn-square" disabled={at >= queue.length - 1} aria-label="Tarjeta siguiente" title="Tarjeta siguiente" onclick={() => go('c', queue[at + 1].id)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg></button>
        </span>
      {/if}
      {#if !card.postponed}<Postpone {card} />{/if}
      <a class="btn btn-ghost btn-square close-card" href={closeHref} aria-label="Cerrar la tarjeta" title="Cerrar"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg></a>
    </div>
   <div class="hero-in">
    <h2 id="card-title">{card.title}</h2>
    {#if lede}<SelectComment enabled={card.status === 'open'} onadd={(q, t) => commentOn(null, q, t)}><p class="card-lede">{lede}</p></SelectComment>{/if}
    <Tags {card} />
    {#if !single}
    <ol class="qbar" aria-label="Avance">
      {#if hasSummary}<li><button class="seg-end" aria-current={step === 0 ? 'step' : undefined} onclick={() => (step = 0)}>Resumen</button></li>{/if}
      {#each card.items as it, i}
        <li class="seg-q"><button class="seg {mark(it)}" class:bare={card.items.length > 8} aria-current={i + 1 === step ? 'step' : undefined} aria-label="Pregunta {i + 1}: {it.label} ({mark(it) === 'done' ? 'enviada' : mark(it) === 'draft' ? 'guardada, sin enviar' : 'pendiente'})" title={it.label} onclick={() => (step = i + 1)}><span aria-hidden="true">{mark(it) === 'done' ? '✓' : i + 1}</span></button></li>
      {/each}
      <li><button class="seg-end" aria-current={step === last ? 'step' : undefined} onclick={() => (step = last)}>Enviar</button></li>
    </ol>
    {/if}
   </div>
  </header>

  <div class="col">
    {#if card.postponed}<Postpone {card} />{/if}
    {#if count && step !== last}
      <div class="alert alert-info alert-soft unsent-note" role="status">
        <p><strong>{count === 1 ? 'Tienes 1 respuesta sin enviar.' : `Tienes ${count} respuestas sin enviar.`}</strong> Se guarda en este navegador y nadie la ve hasta que la envíes.</p>
        <button class="btn btn-primary btn-sm" onclick={() => (step = last)}>Revisar y enviar</button>
      </div>
    {/if}
    {#if desk.arrived}
      <div class="alert alert-warning alert-soft items-start" role="status">
        <p><strong>Llegó la ronda {desk.arrived.to}.</strong> Reemplaza a la {desk.arrived.from}, que ya no necesitas contestar. Tus borradores pasaron a esta ronda donde la pregunta sigue igual.</p>
        <button class="btn btn-ghost btn-sm" onclick={() => (desk.arrived = null)}>Entendido</button>
      </div>
    {/if}

    {#if step === 0}
      <section class="q" aria-labelledby="q-summary">
        <p class="q-count">Resumen</p>
        <p class="ask">
          {#if left.length}<strong>Te {left.length === 1 ? 'falta' : 'faltan'} {left.length} de {card.items.length} decisiones.</strong>{:else}<strong>Ya enviaste todas las decisiones.</strong>{/if}
        </p>
        {@render context()}
        <h3 class="part">Lo que decides, en {card.items.length} preguntas</h3>
        <ol class="review">
          {#each card.items as it, i}
            {@const c = current(it)}
            <li class={mark(it)}><button class="r-row" onclick={() => (step = i + 1)}>
              <span class="r-mark" aria-hidden="true">{mark(it) === 'done' ? '✓' : i + 1}</span>
              <span class="r-text"><strong>{it.label}</strong>
                <span>{#if c.choice}{optName(c.choice)}{#if c.note}{' · '}“{c.note}”{/if}{#if mark(it) === 'draft'}{' · sin enviar'}{/if}{:else if annotatedDraft(card, it.id)}Notas en la imagen, sin opción · sin enviar{:else if annotatedSent(card, it.id)}Notas en la imagen, sin opción{:else if recommended(it)}Recomendado: {recommended(it)}{:else}Sin contestar{/if}</span>
                {#if holds(it)}<span class="r-has">{holds(it)}</span>{/if}
              </span>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
            </button></li>
          {/each}
        </ol>
        {#if left.length}
          <button class="btn btn-outline btn-primary btn-lg approve" onclick={approveAll}>Aprobar todo lo recomendado</button>
          <p class="hint">Elige la opción recomendada en cada pregunta sin contestar y te lleva a enviar. Puedes cambiar cualquiera antes.</p>
        {/if}
      </section>
    {:else if item}
      {@const d = draftOf(card, item.id)}
      {@const s = sent[item.id] || {}}
      <section class="q" aria-labelledby="q-{item.id}">
        <p class="q-count">{#if single}Decisión única{:else}Pregunta {step} de {card.items.length}{/if}
          {#if s.choice && !isDirty(card, item.id)}<span class="ok">· Enviada {ago(s.at)}</span>{/if}
          {#if isDirty(card, item.id)}<span class="draft">· Guardada, sin enviar</span>{:else if annotatedDraft(card, item.id)}<span class="draft">· Notas en la imagen, sin enviar</span>{:else if !s.choice && annotatedSent(card, item.id)}<span class="ok">· Notas enviadas, sin opción</span>{/if}
        </p>
        <!-- A card with one question often asks it in its title: the heading is then kept for screen readers only. -->
        <h3 id="q-{item.id}" class:sr={single && item.label === card.title}>{item.label}</h3>
        {#if !hasSummary && hasContext}
          {#if single}{@render context()}
          {:else}<details class="older card-context" open={step === walk[0]}><summary>Contexto de la tarjeta</summary>{@render context()}</details>{/if}
        {/if}
        {#if item.body_html || item.body}<SelectComment enabled={card.status === 'open'} onadd={(q, t) => commentOn(item, q, t)}><div class="body">{@html item.body_html || md(item.body)}</div></SelectComment>{/if}
        {@render points(item.pros ?? [], item.cons ?? [])}
        {#if item.suggestion}<p class="tip"><strong>Sugerencia:</strong> {item.suggestion}</p>{/if}
        {@render shots(imagesOf(item))}
        {#if protoItem === item.id}<Prototype {card} />{/if}
        {#if item.options.length}
        <fieldset class="opts" class:short={item.options.every((o) => !o.detail && !o.pros.length && !o.cons.length)}>
          <legend class="part">Tu decisión</legend>
          {#each item.options as o, oi}
            {@const chosen = (d.choice ?? s.choice) === o.label}
            <label class="opt" class:chosen>
              <input type="radio" name="opt-{item.id}" value={o.label} checked={chosen} onchange={() => setDraft(card, item.id, { choice: o.label })} />
              <span class="opt-main">
                <span class="opt-label">{oi === 0 ? optName(o.label) : o.label}{#if oi === 0}<span class="badge badge-soft badge-success badge-sm ml-2">Recomendada</span>{/if}</span>
                {#if o.detail}<span class="opt-detail">{o.detail}</span>{/if}
                {@render points(o.pros, o.cons)}
              </span>
            </label>
          {/each}
        </fieldset>
        {/if}
        {@render compose(single ? 'Nota e imágenes (opcional)' : 'Nota (opcional)', { value: d.note ?? s.note ?? '', oninput: (e) => setDraft(card, item.id, { note: e.currentTarget.value }), placeholder: 'Qué cambiarías, o por qué' }, single)}
        {#if single}{@render attachBox()}{/if}
        <p class="hint">{single ? 'Se guarda en este navegador hasta que lo envíes.' : 'Se guarda en este navegador mientras eliges. Se envía todo junto al final.'}</p>
      </section>
    {:else}
      <section class="q" aria-labelledby="q-send">
        <p class="q-count">Último paso</p>
        <h3 id="q-send">Revisa y envía tus decisiones</h3>
        <ul class="review">
          {#each card.items as it, i}
            {@const c = current(it)}
            <li class={mark(it)}><button class="r-row" onclick={() => (step = i + 1)}>
              <span class="r-mark" aria-hidden="true">{mark(it) === 'done' ? '✓' : i + 1}</span>
              <span class="r-text"><strong>{it.label}</strong>
                <span>{optName(c.choice) ?? 'Sin contestar'}{#if c.note}{' · '}“{c.note}”{/if}{#if mark(it) === 'draft'}{' · sin enviar'}{:else if mark(it) === 'done'}{' · enviada'}{/if}</span>
              </span>
              <span class="r-act">{c.choice ? 'Cambiar' : 'Contestar'}</span>
            </button></li>
          {/each}
        </ul>
        {@render compose(withNote ? 'Nota para toda la tarjeta e imágenes (opcional)' : 'Imágenes para tu respuesta (opcional)', withNote ? { value: cardNoteOf(card) ?? sentNote(card), oninput: (e) => setCardNote(card, e.currentTarget.value), placeholder: 'Algo que valga para todas las decisiones' } : null, true)}
        {#if withNote && noteDirty(card)}<p class="draft">Nota guardada en este navegador, sin enviar.</p>{/if}
        {@render attachBox()}
        {#if !count}<p class="hint">{left.length ? 'Aún no eliges nada nuevo. Vuelve a las preguntas o aprueba lo recomendado.' : 'Todo está enviado. No tienes que hacer nada más.'}</p>{/if}
        {#if !hasSummary && left.some((it) => !current(it).choice && recommended(it))}
          <button class="btn btn-outline btn-primary btn-lg approve" onclick={approveAll}>Aprobar todo lo recomendado</button>
        {/if}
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
      <p class="proto-test"><button class="btn btn-ghost btn-sm" onclick={() => simulateNewRound(card)}>Prueba: llega una ronda nueva mientras contestas</button></p>
    {/if}
  </div>

  <footer class="bar">
    <div class="bar-in">
      {#if back !== null}<button class="btn btn-lg" onclick={() => (step = back)}>Atrás</button>{/if}
      {#if step < last}
        <button class="btn grow btn-primary btn-lg" onclick={() => (step = nextStep(step))}>{step === 0 ? (Object.keys(sent).length ? 'Continuar' : 'Empezar') : nextStep(step) === last ? 'Revisar y enviar' : 'Siguiente'}</button>
      {:else if !count && !left.length}
        <a class="btn grow btn-lg" href="#/">Volver a Pendientes</a>
      {:else}
        <button class="btn grow btn-primary btn-lg" disabled={sending} onclick={sendDecisions}>{sending ? 'Enviando…' : single ? 'Enviar decisión' : `Enviar decisiones (${count})`}</button>
      {/if}
    </div>
  </footer>
</article>

{#if desk.lightbox?.cardId === card.id}<Lightbox {card} />{/if}
{#if editing}<Annotate {card} file={editing} onpick={(f) => (editing = f)} onclose={() => (editing = null)} />{/if}
{#if dropping}<div class="drop-veil" popover="manual" aria-hidden="true" {@attach veil}><p>Suelta la imagen: se adjunta y se abre para marcarla</p></div>{/if}

<svelte:window ondragover={dragOver} ondragleave={dragOut} ondrop={drop} onpaste={paste} />
