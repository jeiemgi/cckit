<script>
  // A comment on selected text. Wraps a piece of a card's text: selecting part of it offers «Agregar
  // comentario», which opens a small form under the selection showing the quoted text. Saving hands the
  // quote and the comment to `onadd`; the caller keeps them with the card's unsent answer. The card's text
  // itself is never edited here: a change is asked for with a comment. The comment is Markdown, written
  // with the short toolbar (MdToolbar.svelte), which also shows it formatted.
  import { tick } from 'svelte';
  import MdToolbar from './MdToolbar.svelte';

  let { onadd, enabled = true, children } = $props();
  let host = $state();
  let field = $state();
  let quote = $state('');
  let at = $state(null); // where the offer sits, in the host's own coordinates
  let writing = $state(false);
  let text = $state('');
  let bar = $state();
  let preview = $state(false);

  const MAX = 300; // a longer selection is quoted up to here
  const FORM = 336; // the form's width in px (21rem, .sel-form): the eight buttons of the toolbar in one row

  function read() {
    if (writing) return; // typing the comment moves the selection: the quote is already taken
    const sel = document.getSelection();
    const picked = sel?.toString().replace(/\s+/g, ' ').trim() ?? '';
    if (!enabled || !picked || !sel.rangeCount || !host?.contains(sel.getRangeAt(0).commonAncestorContainer)) {
      at = null;
      return;
    }
    const range = sel.getRangeAt(0).getBoundingClientRect();
    const box = host.getBoundingClientRect();
    quote = picked.length > MAX ? `${picked.slice(0, MAX)}…` : picked;
    at = { top: range.bottom - box.top + 6, left: Math.max(0, Math.min(range.left - box.left, box.width - FORM)) };
  }
  $effect(() => {
    document.addEventListener('selectionchange', read);
    return () => document.removeEventListener('selectionchange', read);
  });

  function start() {
    writing = true;
    tick().then(() => field?.focus());
  }
  function close() {
    writing = false;
    preview = false;
    text = '';
    at = null;
  }
  function save(e) {
    e?.preventDefault();
    const comment = text.trim();
    // the button is never disabled: an empty press goes to the field
    if (!comment) { preview = false; tick().then(() => field?.focus()); return; }
    onadd(quote, comment);
    document.getSelection()?.removeAllRanges();
    close();
  }
  function onKey(e) {
    if (e.key === 'Escape') { e.stopPropagation(); close(); }
    else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) save(e);
    else bar?.shortcut(e);
  }
</script>

<div class="sel-host" bind:this={host}>
  {@render children()}
  {#if at}
    <div class="sel-pop" style="top:{at.top}px;left:{at.left}px">
      {#if writing}
        <form class="sel-form" onsubmit={save}>
          <blockquote class="sel-quote">{quote}</blockquote>
          <MdToolbar bind:this={bar} {field} bind:value={text} bind:preview label="Formato del comentario" />
          <textarea class="textarea textarea-sm w-full" hidden={preview} rows="3" placeholder="Tu comentario sobre este texto" aria-label="Comentario sobre el texto seleccionado" bind:this={field} bind:value={text} onkeydown={onKey}></textarea>
          <div class="sel-actions">
            <button type="button" class="btn btn-sm btn-ghost" onclick={close}>Cancelar</button>
            <button type="submit" class="btn btn-sm btn-primary">Guardar comentario</button>
          </div>
        </form>
      {:else}
        <!-- mousedown is stopped so the press does not clear the selection it comments on -->
        <button type="button" class="btn btn-sm btn-neutral sel-offer" onmousedown={(e) => e.preventDefault()} onclick={start}><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" /></svg>Agregar comentario</button>
      {/if}
    </div>
  {/if}
</div>
