<script>
  // One of the card's images, large, over the card. Tap the image for a point, drag for a box; each new
  // mark gets a number and its own note. Marks sent before show faded, and the person can take back
  // their own. Arrows (and the ← → keys) move between the card's images; Esc closes.
  import { desk, visualOf, setVisual, sentMarks, withdrawMark, imageNoteOf, setImageNote, closeImage } from './lib/store.svelte.js';

  let { card } = $props();
  const images = $derived(card.images || []);
  const index = $derived(Math.min(desk.lightbox?.index ?? 0, images.length - 1));
  const image = $derived(images[index]);
  const newest = $derived(images.reduce((best, im) => (!best || (im.created_at ?? '') > (best.created_at ?? '') ? im : best), null));
  const mine = $derived(visualOf(card).marks.filter((m) => m.image_id === image?.id));
  const before = $derived(image ? sentMarks(card, image.id) : []);
  const editable = $derived(card.status === 'open');
  let frame = $state(null);
  let drag = $state(null);
  let error = $state('');
  let dialog = $state(null);

  const go = (d) => (desk.lightbox = { cardId: card.id, index: (index + d + images.length) % images.length });
  const clamp = (v) => Math.min(1, Math.max(0, v));
  function at(e) {
    const r = frame.getBoundingClientRect();
    return { x: clamp((e.clientX - r.left) / r.width), y: clamp((e.clientY - r.top) / r.height), px: e.clientX, py: e.clientY };
  }
  function down(e) {
    if (!editable || e.button > 0) return;
    frame.setPointerCapture(e.pointerId);
    drag = { start: at(e), now: at(e) };
  }
  function move(e) { if (drag) drag = { ...drag, now: at(e) }; }
  function up(e) {
    if (!drag) return;
    const { start } = drag;
    const end = at(e);
    drag = null;
    const moved = Math.hypot(end.px - start.px, end.py - start.py) > 8;
    const mark = moved
      ? { image_id: image.id, kind: 'box', x: Math.min(start.x, end.x), y: Math.min(start.y, end.y), w: Math.max(0.002, Math.abs(end.x - start.x)), h: Math.max(0.002, Math.abs(end.y - start.y)), note: '' }
      : { image_id: image.id, kind: 'point', x: end.x, y: end.y, note: '' };
    setVisual(card, { marks: [...visualOf(card).marks, mark] });
    queueMicrotask(() => document.getElementById(`mark-note-${mine.length - 1}`)?.focus());
  }
  const all = () => visualOf(card).marks;
  function setNote(m, note) { setVisual(card, { marks: all().map((x) => (x === m ? { ...x, note } : x)) }); }
  function remove(m) { setVisual(card, { marks: all().filter((x) => x !== m) }); }
  async function takeBack(m) {
    error = '';
    try { await withdrawMark(card, m); } catch (e) { error = `No se pudo quitar (${e.message}).`; }
  }
  function key(e) {
    if (e.key === 'Escape') closeImage();
    else if (e.key === 'ArrowRight' && !e.target.closest('textarea,input')) go(1);
    else if (e.key === 'ArrowLeft' && !e.target.closest('textarea,input')) go(-1);
  }
  const style = (m) => (m.kind === 'box' ? `left:${m.x * 100}%;top:${m.y * 100}%;width:${m.w * 100}%;height:${m.h * 100}%` : `left:${m.x * 100}%;top:${m.y * 100}%`);
  const label = (m) => (m.kind === 'box' ? 'Caja' : 'Punto');
  $effect(() => { dialog?.focus(); });
</script>

<svelte:window onkeydown={key} />

{#if image}
  <div class="lightbox" role="dialog" aria-modal="true" aria-label="Imagen {index + 1} de {images.length}" tabindex="-1" bind:this={dialog}>
    <header class="lb-head">
      <p class="lb-count">Imagen {index + 1} de {images.length}{#if images.length > 1 && image === newest}<span class="badge badge-neutral">La más reciente</span>{/if}</p>
      <button class="btn btn-ghost btn-square" onclick={closeImage} aria-label="Cerrar" title="Cerrar"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg></button>
    </header>
    <div class="lb-stage">
      {#if images.length > 1}<button class="lb-arrow prev" onclick={() => go(-1)} aria-label="Imagen anterior"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg></button>{/if}
      <div class="lb-frame" class:editable bind:this={frame} onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={() => (drag = null)} role="presentation">
        <img src={image.src} alt={image.alt} width={image.width} height={image.height} draggable="false" />
        {#each before as m}<span class="mk old {m.kind}" style={style(m)}><b>{m.n}</b></span>{/each}
        {#each mine as m, i}<span class="mk new {m.kind}" style={style(m)}><b>{i + 1}</b></span>{/each}
        {#if drag}
          {@const a = drag.start}{@const b = drag.now}
          <span class="mk new box" style="left:{Math.min(a.x, b.x) * 100}%;top:{Math.min(a.y, b.y) * 100}%;width:{Math.abs(b.x - a.x) * 100}%;height:{Math.abs(b.y - a.y) * 100}%"></span>
        {/if}
      </div>
      {#if images.length > 1}<button class="lb-arrow next" onclick={() => go(1)} aria-label="Imagen siguiente"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7" /></svg></button>{/if}
    </div>
    <div class="lb-side">
      {#if editable}<p class="hint">Toca la imagen para marcar un punto, o arrastra para marcar una caja.</p>{/if}
      {#if mine.length}
        <ol class="lb-marks" aria-label="Tus marcas sin enviar">
          {#each mine as m, i}
            <li>
              <span class="mk-n">{i + 1}</span>
              <label class="grow"><span class="sr">Nota de la marca {i + 1}</span>
                <input id="mark-note-{i}" class="input input-bordered input-sm w-full" value={m.note} placeholder="{label(m)}: qué cambiarías aquí" oninput={(e) => setNote(m, e.currentTarget.value)} />
              </label>
              <button class="btn btn-ghost btn-sm" onclick={() => remove(m)}>Quitar</button>
            </li>
          {/each}
        </ol>
        <p class="draft">Marcas guardadas en este navegador, sin enviar.</p>
      {/if}
      {#if before.length}
        <details class="lb-before">
          <summary>{before.length === 1 ? '1 marca enviada antes' : `${before.length} marcas enviadas antes`}</summary>
          <ol class="lb-marks">
            {#each before as m}
              <li>
                <span class="mk-n old">{m.n}</span>
                <span class="grow">{label(m)}{#if m.note}: {m.note}{/if}</span>
                {#if m.mine && editable}<button class="btn btn-ghost btn-sm" onclick={() => takeBack(m)}>Quitar</button>{/if}
              </li>
            {/each}
          </ol>
        </details>
      {/if}
      {#if editable}
        <label class="field"><span>Nota de esta imagen (opcional)</span>
          <textarea class="textarea textarea-bordered" rows="2" value={imageNoteOf(card, image.id)} oninput={(e) => setImageNote(card, image.id, e.currentTarget.value)} placeholder="Algo sobre la imagen entera"></textarea>
        </label>
      {/if}
      {#if error}<p class="error" role="alert">{error}</p>{/if}
      <button class="btn btn-primary btn-lg w-full" onclick={closeImage}>Listo</button>
    </div>
  </div>
{/if}
