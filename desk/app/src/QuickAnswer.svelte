<script>
  // One-press answer: the card's options as buttons, inside a list row, in the card's summary, or for a
  // group of alike cards at once. The press waits out the undo window (store.svelte.js quickAnswer).
  import { desk, quickOptions, quickAnswer, undoQuick } from './lib/store.svelte.js';
  let { cards, group = false } = $props();
  const opts = $derived(quickOptions(cards[0]) || []);
  const queued = $derived(cards.length > 0 && cards.every((c) => desk.queued[c.id]));
</script>

{#if queued}
  <p class="quick quick-wait" role="status">
    <span>{group ? `${cards.length} respuestas` : `«${desk.queued[cards[0].id]}»`} {group ? 'se envían' : 'se envía'} en unos segundos.</span>
    <button type="button" class="btn btn-sm btn-ghost" onclick={undoQuick}>Deshacer</button>
  </p>
{:else if opts.length}
  <div class="quick" role="group" aria-label={group ? `Contestar las ${cards.length} iguales` : `Contestar «${cards[0].title}»`}>
    {#each opts as o (o)}
      <button type="button" class="btn btn-sm" onclick={() => quickAnswer(cards, o)}>{o}{#if group}<span class="badge badge-sm">{cards.length}</span>{/if}</button>
    {/each}
  </div>
{/if}
