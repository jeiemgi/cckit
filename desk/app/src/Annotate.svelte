<script>
  // An image the person attached (picked, dropped on the card or pasted), full screen, to mark and note
  // before it is sent. It works like the viewer of the card's own images (Lightbox.svelte): a tap marks
  // a point, a drag marks a box, and each mark takes a note. The marks are the person's own drawing on
  // their own image, so they are drawn into the copy that is sent (lib/flatten.js) instead of being
  // stored as marks of the card. «Listo», Esc or the × keep them; the arrows move between the
  // attached images.
  import { filesOf, setFiles, drawnOf, redraw } from './lib/store.svelte.js';
  import Frame from './Frame.svelte';
  import { groupVars, imageVars, frameOf, ratio } from './lib/images.js';

  let { card, file, onpick, onclose } = $props();
  const files = $derived(filesOf(card));
  const index = $derived(Math.max(0, files.indexOf(file)));
  // The image as it was picked, and what was drawn on it so far. Read again when another image opens.
  let source = $state(null);
  let src = $state('');
  let marks = $state([]);
  let note = $state('');
  let im = $state(null); // { id, width, height } once the picture has loaded
  $effect(() => {
    const d = drawnOf(file);
    source = d.source;
    marks = d.marks.map((m) => ({ ...m }));
    note = d.note;
    im = null;
    const url = URL.createObjectURL(d.source);
    src = url;
    return () => URL.revokeObjectURL(url);
  });
  const loaded = (e) => { im = { id: 'attached', width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight }; };
  const tall = $derived(Boolean(im) && 1 / ratio(im) > 1.5);

  let frame = $state(null);
  let drag = $state(null); // { start, now }
  let open = $state(null); // index of the mark whose note floats beside it
  let pop = $state(null);
  let popAt = $state({ left: 0, top: 0 });
  let dialog = $state(null);
  let busy = $state(false);
  let error = $state('');
  const current = $derived(open === null ? null : marks[open]);

  const clamp = (v) => Math.min(1, Math.max(0, v));
  function spot(e) {
    const r = frame.getBoundingClientRect();
    return { x: clamp((e.clientX - r.left) / r.width), y: clamp((e.clientY - r.top) / r.height), px: e.clientX, py: e.clientY };
  }
  const dragged = (a, b) => Math.hypot(b.px - a.px, b.py - a.py) > 8; // less is a tap that slipped
  function down(e) {
    if (open !== null || e.button > 0 || busy) return; // with a note open, a tap outside only closes it
    frame.setPointerCapture(e.pointerId);
    drag = { start: spot(e), now: spot(e) };
  }
  function move(e) { if (drag) drag = { ...drag, now: spot(e) }; }
  function up(e) {
    if (!drag) return;
    const { start } = drag;
    const end = spot(e);
    drag = null;
    marks = [...marks, dragged(start, end)
      ? { kind: 'box', x: Math.min(start.x, end.x), y: Math.min(start.y, end.y), w: Math.max(0.002, Math.abs(end.x - start.x)), h: Math.max(0.002, Math.abs(end.y - start.y)), note: '' }
      : { kind: 'point', x: end.x, y: end.y, note: '' }];
    open = marks.length - 1;
  }
  function closeNote() {
    const id = open === null ? null : `amk-${open}`;
    open = null;
    queueMicrotask(() => (document.getElementById(id) ?? dialog)?.focus());
  }
  function remove(i) { open = null; marks = marks.filter((_, k) => k !== i); dialog?.focus(); }
  // Beside the mark: to its right, else to its left, else under or over it, inside the visible screen.
  function placeNote() {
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
  $effect(() => { if (pop && open !== null) pop.querySelector('textarea')?.focus(); });

  // Keeps what was drawn: the attached file becomes the copy with the marks and notes in it.
  async function keep() {
    error = '';
    busy = true;
    try { return await redraw(card, file, $state.snapshot(marks), note); }
    catch (e) { error = `No se pudieron guardar las marcas (${e.message}).`; return null; }
    finally { busy = false; }
  }
  async function finish() {
    if (busy) return;
    if (await keep()) onclose();
  }
  async function go(d) {
    if (busy) return;
    open = null;
    const to = (index + d + files.length) % files.length;
    if (await keep()) onpick(filesOf(card)[to]);
  }
  function discard() {
    setFiles(card, files.filter((f) => f !== file));
    onclose();
  }
  // Esc reaches the dialog as its cancel event: it closes the note first, then the editor.
  function cancel(e) { e.preventDefault(); if (open !== null) closeNote(); else finish(); }
  function key(e) {
    if (files.length < 2 || e.target.closest('textarea,input')) return;
    if (e.key === 'ArrowRight') go(1);
    else if (e.key === 'ArrowLeft') go(-1);
  }
  const style = (m) => (m.kind === 'box' ? `left:${m.x * 100}%;top:${m.y * 100}%;width:${m.w * 100}%;height:${m.h * 100}%` : `left:${m.x * 100}%;top:${m.y * 100}%`);
  const label = (m) => (m.kind === 'box' ? 'Cuadro' : 'Punto');
  // A modal dialog sits in the browser's top layer, above the rail, the sticky headers and the card.
  $effect(() => { if (dialog && !dialog.open) dialog.showModal(); dialog?.focus(); });
</script>

<svelte:window onkeydown={key} onresize={placeNote} />

<dialog class="modal lightbox annotate" aria-label="Marcar la imagen adjunta" tabindex="-1" bind:this={dialog} oncancel={cancel}>
  <header class="lb-head">
    <p class="lb-count">Imagen adjunta{files.length > 1 ? ` ${index + 1} de ${files.length}` : ''}</p>
    <button class="btn btn-ghost btn-square" onclick={finish} aria-label="Cerrar" title="Cerrar"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg></button>
  </header>
  <div class="lb-stage" class:solo={files.length < 2} class:tall onpointerdown={() => { if (open !== null) closeNote(); }} role="presentation">
    {#if files.length > 1}<button class="lb-arrow prev" onclick={() => go(-1)} aria-label="Imagen anterior"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg></button>{/if}
    <div class="lb-scroll" onscroll={placeNote}><div class="lb-group" style={im ? groupVars([im]) : ''}>
      {#each [src] as shown (shown)}
        {@const drawing = drag && dragged(drag.start, drag.now)}
        <div class="lb-item" style={im ? imageVars(im) : ''}><Frame kind={im ? frameOf(im) : 'plain'}>
          <div class="lb-frame" class:editable={open === null} class:drawing bind:this={frame} onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={() => (drag = null)} role="presentation">
            <img {src} alt="Imagen adjunta {index + 1}" draggable="false" onload={loaded} />
            {#each marks as m, i}
              <span class="mk new {m.kind}" class:on={open === i} style={style(m)}>
                <button id="amk-{i}" onpointerdown={(e) => e.stopPropagation()} onclick={() => (open === i ? closeNote() : (open = i))} aria-expanded={open === i} aria-label="{label(m)} {i + 1}{m.note ? `: ${m.note}` : ''}">{i + 1}</button>
              </span>
            {/each}
            {#if drawing}
              {@const a = drag.start}{@const b = drag.now}
              <span class="mk new box" style="left:{Math.min(a.x, b.x) * 100}%;top:{Math.min(a.y, b.y) * 100}%;width:{Math.abs(b.x - a.x) * 100}%;height:{Math.abs(b.y - a.y) * 100}%"></span>
            {/if}
          </div>
        </Frame></div>
      {/each}
    </div></div>
    {#if files.length > 1}<button class="lb-arrow next" onclick={() => go(1)} aria-label="Imagen siguiente"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7" /></svg></button>{/if}
  </div>
  {#if current}
    <div class="lb-pop" role="dialog" aria-label="{label(current)} {open + 1}" bind:this={pop} style="left:{popAt.left}px;top:{popAt.top}px">
      <textarea class="textarea textarea-bordered" rows="3" maxlength="1000" aria-label="Nota de la marca {open + 1}" value={current.note} placeholder="Qué cambiarías aquí" oninput={(e) => (marks[open].note = e.currentTarget.value)} onkeydown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); closeNote(); } }}></textarea>
      <div class="lb-pop-foot">
        <button class="btn btn-ghost btn-sm" onclick={() => remove(open)}>Quitar</button>
        <button class="btn btn-primary btn-sm" onclick={closeNote}>Guardar</button>
      </div>
    </div>
  {/if}
  <div class="lb-side">
    <p class="hint">Haz clic para marcar un punto o arrastra para marcar un cuadro. Las marcas y sus notas quedan dibujadas en la imagen y se envían con tu respuesta.</p>
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    <div class="lb-row">
      <label class="field"><span class="sr">Nota sobre la imagen entera (opcional)</span>
        <textarea class="textarea textarea-bordered" rows="1" maxlength="1000" bind:value={note} placeholder="Nota sobre la imagen entera (opcional)"></textarea>
      </label>
      <button class="btn btn-ghost" onclick={discard} disabled={busy}>Quitar imagen</button>
      <button class="btn btn-primary" onclick={finish} disabled={busy}>{busy ? 'Guardando…' : 'Listo'}</button>
    </div>
  </div>
</dialog>
