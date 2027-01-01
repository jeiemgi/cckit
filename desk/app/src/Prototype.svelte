<script>
  // The card's prototype inside the card, wider than the text, in a sandboxed frame (never
  // allow-same-origin). The hosted pin script inside the frame (static/proto-pins.js) reports notes
  // by postMessage; they are kept with the card's other unsent pieces and go with "Enviar decisiones".
  // A message is trusted only from this frame's own window; note text is shown as text.
  import Frame from './Frame.svelte';
  import Sizes from './Sizes.svelte';
  import { visualOf, setVisual } from './lib/store.svelte.js';

  let { card } = $props();
  let frame = $state(null);
  let full = $state(false);
  let phone = $state(false); // the size the frame shows; it animates to the other
  let box = $state(null);
  $effect(() => {
    if (!box) return;
    if (full && !box.open) box.showModal();
    else if (!full && box.open) box.close();
  });
  const editable = $derived(card.status === 'open');
  const notes = $derived(visualOf(card).proto_notes);
  const sentNotes = $derived((card.answers || []).flatMap((a) => a.proto_notes || []));
  const labels = { pin: 'Anotar', armed: 'Toca donde va la nota', note: 'Nota', remove: 'Quitar', done: 'Listo' };

  const tell = (page) => frame?.contentWindow?.postMessage({ desk: 'pins', action: 'notes', page, notes: $state.snapshot(notes), labels }, '*');
  const write = (next) => setVisual(card, { proto_notes: next });

  function receive(e) {
    const data = e.data;
    if (!frame || e.source !== frame.contentWindow || !data || data.desk !== 'pins' || typeof data.page !== 'string') return;
    if (data.action === 'hello') return tell(data.page);
    if (!editable) return;
    if (data.action === 'set' && data.note && typeof data.note === 'object') {
      const n = data.note;
      const note = { id: String(n.id), page: data.page, x: Number(n.x), y: Number(n.y), target: String(n.target ?? '').slice(0, 120), note: String(n.note ?? '').slice(0, 1000) };
      const list = [...notes];
      const at = list.findIndex((x) => x.id === note.id);
      if (at >= 0) list[at] = note;
      else list.push(note);
      write(list);
    } else if (data.action === 'remove') {
      write(notes.filter((x) => x.id !== String(data.id)));
    }
  }
  function remove(note) {
    write(notes.filter((n) => n.id !== note.id));
    tell(note.page);
  }
  const pages = $derived(new Set(notes.map((n) => n.page)));
  const text = (n) => `${pages.size > 1 ? `${n.page} · ` : ''}${n.target ? `«${n.target}» ` : ''}${n.note}`;
</script>

<svelte:window onmessage={receive} />

<section class="proto-sec" aria-labelledby="proto-h">
  <div class="proto-top">
    <h4 id="proto-h">Prototipo</h4>
    <Sizes {phone} onpick={(v) => (phone = v)} />
    <button class="btn btn-outline btn-sm" onclick={() => (full = true)}>Ver en grande</button>
    <a class="btn btn-ghost btn-sm" href={card.prototype} target="_blank" rel="noopener noreferrer">En otra pestaña</a>
  </div>
  {#if editable}<p class="hint">Toca Anotar dentro del prototipo y luego el punto de tu nota. Tus notas se envían con tus decisiones.</p>{/if}
  <!-- One dialog, always in the card: "Ver en grande" lifts it into the top layer with showModal(), so the
       prototype grows above everything without moving in the page, and its frame does not reload. -->
  <dialog class="proto-wrap" class:full aria-label="Prototipo" bind:this={box} onclose={() => (full = false)}>
    {#if full}<button class="btn proto-close" onclick={() => (full = false)}>Cerrar el prototipo</button>{/if}
    <Frame kind={phone ? 'phone' : 'window'} label="Prototipo"><iframe bind:this={frame} class="proto" src={card.prototype} title="Prototipo" sandbox="allow-scripts allow-forms allow-modals" referrerpolicy="no-referrer"></iframe></Frame>
  </dialog>
  {#if notes.length}
    <ol class="lb-marks" aria-label="Tus notas en el prototipo, sin enviar">
      {#each notes as n, i}
        <li><span class="mk-n">{i + 1}</span><span class="grow">{text(n)}</span><button class="btn btn-ghost btn-sm" onclick={() => remove(n)}>Quitar</button></li>
      {/each}
    </ol>
    <p class="draft">Notas guardadas en este navegador, sin enviar.</p>
  {/if}
  {#if sentNotes.length}
    <details class="lb-before"><summary>{sentNotes.length === 1 ? '1 nota enviada antes' : `${sentNotes.length} notas enviadas antes`}</summary>
      <ol class="lb-marks">{#each sentNotes as n, i}<li><span class="mk-n old">{i + 1}</span><span class="grow">{text(n)}</span></li>{/each}</ol>
    </details>
  {/if}
</section>
