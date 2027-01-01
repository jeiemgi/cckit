<script>
  // One of the card's images, large, over the card, with no frame. The desktop and phone images of one
  // screen show one at a time, behind the size switch. A click zooms in and out. "Marcar", a button outside
  // the image, turns marking on: then a tap marks a point, a drag marks a box. Placing a mark opens its note floating beside it; tapping a mark
  // opens it again. Marks sent before show faded, and the person can take back their own. Arrows (and the
  // ← → keys) move between the card's images; Esc closes the note, then the image, and so does the browser's Back.
  import { desk, visualOf, setVisual, sentMarks, withdrawMark, imageNoteOf, setImageNote, showImage, closeImage, morphName } from './lib/store.svelte.js';

  import Sizes from './Sizes.svelte';
  import ShotBar from './ShotBar.svelte';
  import { groupImages, groupVars, imageVars, ratio } from './lib/images.js';

  let { card } = $props();
  const images = $derived(card.images || []);
  const index = $derived(Math.max(0, images.findIndex((im) => im.id === desk.lightbox?.imageId)));
  const groups = $derived(groupImages(images));
  const at = $derived(Math.max(0, groups.findIndex((g) => g.includes(images[index]))));
  const group = $derived(groups[at] ?? []);
  const pair = $derived(group.length === 2);
  const shown = $derived(images[index] ? [images[index]] : []); // one image at a time
  let marking = $state(false);
  let zoom = $state(false);
  let skip = false; // the click that closed a note does not zoom
  function size(phone) { zoom = false; open = null; showImage(card, group[phone ? 1 : 0]); }
  function click(e) {
    if (skip) { skip = false; return; }
    if (!marking && !open && !e.target.closest('.mk')) zoom = !zoom;
  }
  // A tall capture (a whole page) shows at a readable width and scrolls; marks stay on the image.
  const tall = $derived(shown.length === 1 && 1 / ratio(shown[0]) > 1.5);
  let scroller = $state(null);
  const newest = $derived(images.reduce((best, im) => (!best || (im.created_at ?? '') > (best.created_at ?? '') ? im : best), null));
  const mineOn = (id) => visualOf(card).marks.filter((m) => m.image_id === id);
  const marksOn = (list, id) => (list === 'mine' ? mineOn(id) : sentMarks(card, id));
  const unsent = $derived(group.reduce((n, im) => n + mineOn(im.id).length, 0));
  const editable = $derived(card.status === 'open');
  let frames = $state({}); // by image id
  let drag = $state(null); // { id, start, now }
  let error = $state('');
  let dialog = $state(null);
  const title = $derived(`Imagen ${at + 1} de ${groups.length}`);
  let open = $state(null); // { id, list: 'mine' | 'before', i }: the mark whose note floats beside it
  let pop = $state(null);
  let popAt = $state({ left: 0, top: 0 });
  const current = $derived(open ? marksOn(open.list, open.id)[open.i] : null);

  const go = (d) => {
    open = null;
    zoom = false;
    error = '';
    showImage(card, groups[(at + d + groups.length) % groups.length][0]);
  };
  const clamp = (v) => Math.min(1, Math.max(0, v));
  function spot(e, id) {
    const r = frames[id].getBoundingClientRect();
    return { x: clamp((e.clientX - r.left) / r.width), y: clamp((e.clientY - r.top) / r.height), px: e.clientX, py: e.clientY };
  }
  const dragged = (a, b) => Math.hypot(b.px - a.px, b.py - a.py) > 8; // less is a tap that slipped
  function down(e, id) {
    if (!editable || !marking || open || e.button > 0) return; // with a note open, a tap outside only closes it
    frames[id].setPointerCapture(e.pointerId);
    drag = { id, start: spot(e, id), now: spot(e, id) };
  }
  // Dragging a box near the top or bottom edge of a tall image scrolls it along.
  function move(e) {
    if (!drag) return;
    if (tall && scroller) {
      const r = scroller.getBoundingClientRect();
      const edge = 48;
      if (e.clientY > r.bottom - edge) scroller.scrollBy(0, 16);
      else if (e.clientY < r.top + edge) scroller.scrollBy(0, -16);
    }
    drag = { ...drag, now: spot(e, drag.id) };
  }
  function up(e) {
    if (!drag) return;
    const { id, start } = drag;
    const end = spot(e, id);
    drag = null;
    const mark = dragged(start, end)
      ? { image_id: id, kind: 'box', x: Math.min(start.x, end.x), y: Math.min(start.y, end.y), w: Math.max(0.002, Math.abs(end.x - start.x)), h: Math.max(0.002, Math.abs(end.y - start.y)), note: '' }
      : { image_id: id, kind: 'point', x: end.x, y: end.y, note: '' };
    setVisual(card, { marks: [...all(), mark] });
    show(id, 'mine', mineOn(id).length - 1);
  }
  function show(id, list, i) { error = ''; open = { id, list, i }; }
  function closeNote() {
    const id = open && `mk-${open.id}-${open.list}-${open.i}`;
    open = null;
    queueMicrotask(() => (document.getElementById(id) ?? dialog)?.focus());
  }
  // Beside the mark: to its right, else to its left, else under or over it, always inside the visible
  // part of the screen (a phone's keyboard takes some of it).
  function placeNote() {
    const frame = frames[open?.id];
    if (!pop || !frame || !current) return;
    const gap = 12;
    const r = frame.getBoundingClientRect();
    const view = window.visualViewport;
    const W = view?.width ?? innerWidth;
    const H = view?.height ?? innerHeight;
    const { offsetWidth: w, offsetHeight: h } = pop;
    const x0 = r.left + current.x * r.width;
    const y0 = r.top + current.y * r.height;
    const x1 = x0 + (current.w ?? 0) * r.width;
    const y1 = y0 + (current.h ?? 0) * r.height;
    const dot = current.kind === 'point' ? 10 : 0;
    let left = x1 + dot + gap;
    let top = y0 - dot;
    if (left + w > W - gap) left = x0 - dot - gap - w;
    if (left < gap) {
      left = x0 - dot;
      top = y1 + dot + gap;
      if (top + h > H - gap) top = y0 - dot - gap - h;
    }
    const inside = (v, size, max) => Math.max(gap, Math.min(v, max - size - gap));
    popAt = { left: inside(left, w, W), top: inside(top, h, H) };
  }
  $effect(() => {
    if (!pop || !current) return;
    placeNote();
    const view = window.visualViewport;
    view?.addEventListener('resize', placeNote);
    return () => view?.removeEventListener('resize', placeNote);
  });
  $effect(() => { if (pop && open) pop.querySelector('textarea, button')?.focus(); });
  const all = () => visualOf(card).marks;
  function setNote(m, note) { setVisual(card, { marks: all().map((x) => (x === m ? { ...x, note } : x)) }); }
  function remove(m) { open = null; setVisual(card, { marks: all().filter((x) => x !== m) }); dialog?.focus(); }
  async function takeBack(m) {
    error = '';
    try { await withdrawMark(card, m); open = null; dialog?.focus(); } catch (e) { error = `No se pudo quitar (${e.message}).`; }
  }
  // Esc reaches the dialog as its cancel event: it closes the note first, then the image.
  function cancel(e) { e.preventDefault(); if (open) closeNote(); else closeImage(); }
  function key(e) {
    if (e.key === 'ArrowRight' && !e.target.closest('textarea,input')) go(1);
    else if (e.key === 'ArrowLeft' && !e.target.closest('textarea,input')) go(-1);
  }
  const style = (m) => (m.kind === 'box' ? `left:${m.x * 100}%;top:${m.y * 100}%;width:${m.w * 100}%;height:${m.h * 100}%` : `left:${m.x * 100}%;top:${m.y * 100}%`);
  const label = (m) => (m.kind === 'box' ? 'Cuadro' : 'Punto');
  // A modal dialog sits in the browser's top layer, above the rail, the sticky headers and any
  // container that would clip a fixed layer.
  $effect(() => { if (dialog && !dialog.open) dialog.showModal(); dialog?.focus(); });
</script>

<svelte:window onkeydown={key} onresize={placeNote} />

{#snippet pin(m, n, id, list, i)}
  {@const on = open?.id === id && open.list === list && open.i === i}
  <span class="mk {list === 'mine' ? 'new' : 'old'} {m.kind}" class:on style={style(m)}>
    <button id="mk-{id}-{list}-{i}" onpointerdown={(e) => e.stopPropagation()} onclick={() => (on ? closeNote() : show(id, list, i))} aria-expanded={on} aria-label="{label(m)} {n}{m.note ? `: ${m.note}` : ''}">{n}</button>
  </span>
{/snippet}

{#if group.length}
  <dialog class="modal lightbox" aria-label={title} tabindex="-1" bind:this={dialog} oncancel={cancel} onclose={() => { if (desk.lightbox) closeImage(); }}>
    <header class="lb-head" data-theme="dark">
      <p class="lb-count">{title}{#if groups.length > 1 && group.includes(newest)}<span class="badge badge-neutral">La más reciente</span>{/if}</p>
      <div class="lb-tools">
        {#if pair}<Sizes phone={group[1] === shown[0]} onpick={size} />{/if}
        {#if editable}
          <button class="btn btn-sm btn-square {marking ? 'btn-primary' : 'btn-outline'}" aria-pressed={marking} aria-label="Marcar puntos y cuadros" title="Marcar puntos y cuadros" onclick={() => { marking = !marking; open = null; }}><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="6" /><path d="M12 2v6M12 16v6M2 12h6M16 12h6" /></svg></button>
          {#each shown as im (im.id)}
            <div class="dropdown dropdown-end">
              <button type="button" class="btn btn-sm btn-square {imageNoteOf(card, im.id) ? 'btn-primary' : 'btn-outline'}" aria-label="Nota sobre la imagen entera" title="Nota sobre la imagen entera"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v11H9l-5 4z" /></svg></button>
              <div class="dropdown-content lb-note"><textarea class="textarea textarea-bordered" rows="3" aria-label="Nota sobre la imagen entera" value={imageNoteOf(card, im.id)} oninput={(e) => setImageNote(card, im.id, e.currentTarget.value)} placeholder="Nota sobre la imagen entera (opcional)"></textarea></div>
            </div>
          {/each}
        {/if}
      </div>
      <button class="btn btn-ghost btn-square" onclick={closeImage} aria-label="Cerrar" title="Cerrar"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg></button>
    </header>
    <div class="lb-stage" class:solo={groups.length === 1} class:tall={tall && !zoom} class:zoom onpointerdown={() => { if (open) { skip = true; closeNote(); } else skip = false; }} role="presentation">
      {#if groups.length > 1}<button class="lb-arrow prev" onclick={() => go(-1)} aria-label="Imagen anterior"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg></button>{/if}
      <div class="lb-scroll" bind:this={scroller} onscroll={placeNote}><div class="lb-group" style={groupVars(shown)}>
        {#each shown as im (im.id)}
          {@const drawing = drag?.id === im.id && dragged(drag.start, drag.now)}
          <div class="lb-item" style="{imageVars(im)};view-transition-class:shot;view-transition-name:{morphName(im)}">
          <ShotBar {im} />
          <div class="lb-frame" class:editable={editable && marking && !open} class:zoomable={!marking} class:drawing bind:this={frames[im.id]} onclick={click} onpointerdown={(e) => down(e, im.id)} onpointermove={move} onpointerup={up} onpointercancel={() => (drag = null)} role="presentation">
            <img src={im.src} alt={im.alt} width={im.width} height={im.height} draggable="false" />
            {#each marksOn('before', im.id) as m, i}{@render pin(m, m.n, im.id, 'before', i)}{/each}
            {#each mineOn(im.id) as m, i}{@render pin(m, i + 1, im.id, 'mine', i)}{/each}
            {#if drawing}
              {@const a = drag.start}{@const b = drag.now}
              <span class="mk new box" style="left:{Math.min(a.x, b.x) * 100}%;top:{Math.min(a.y, b.y) * 100}%;width:{Math.abs(b.x - a.x) * 100}%;height:{Math.abs(b.y - a.y) * 100}%"></span>
            {/if}
          </div>
          </div>
        {/each}
      </div></div>
      {#if groups.length > 1}<button class="lb-arrow next" onclick={() => go(1)} aria-label="Imagen siguiente"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7" /></svg></button>{/if}
    </div>
    {#if current}
      <div class="lb-pop" role="dialog" aria-label="{label(current)} {open.list === 'mine' ? open.i + 1 : current.n}" bind:this={pop} style="left:{popAt.left}px;top:{popAt.top}px">
        {#if open.list === 'mine'}
          <textarea class="textarea textarea-bordered" rows="3" maxlength="1000" aria-label="Nota de la marca {open.i + 1}" value={current.note} placeholder="Qué cambiarías aquí" oninput={(e) => setNote(current, e.currentTarget.value)} onkeydown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); closeNote(); } }}></textarea>
          <div class="lb-pop-foot">
            <button class="btn btn-ghost btn-sm" onclick={() => remove(current)}>Quitar</button>
            <button class="btn btn-primary btn-sm" onclick={closeNote}>Guardar</button>
          </div>
        {:else}
          <p class="meta">Enviada antes</p>
          <p class="lb-pop-note">{current.note || 'Sin nota.'}</p>
          {#if error}<p class="error" role="alert">{error}</p>{/if}
          <div class="lb-pop-foot">
            {#if current.mine && editable}<button class="btn btn-ghost btn-sm" onclick={() => takeBack(current)}>Quitar</button>{/if}
            <button class="btn btn-sm" onclick={closeNote}>Cerrar</button>
          </div>
        {/if}
      </div>
    {/if}
    <p class="lb-hint">{marking ? 'Clic: punto · Arrastrar: cuadro' : `Clic: acercar o alejar${editable ? ' · Activa «Marcar» para dejar puntos y cuadros con nota' : ''}`}{unsent ? ` · ${unsent === 1 ? '1 marca sin enviar: se envía' : `${unsent} marcas sin enviar: se envían`} con la tarjeta` : ''}</p>
  </dialog>
{/if}
