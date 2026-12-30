<script>
  // One ticket on the Board: its number, title and labels; a press opens it on GitHub.
  let { card } = $props();
</script>

<a class="bcard" href={card.url} target="_blank" rel="noopener">
  <span class="bcard-num">{card.kind === 'pr' ? `PR ${card.id}` : `#${card.id}`}</span>
  <strong class="bcard-title">{card.title}</strong>
  {#if card.labels?.length}<span class="bcard-labels">{#each card.labels as l}<span class="badge badge-sm badge-ghost">{l}</span>{/each}</span>{/if}
</a>

<style>
  .bcard { display: flex; flex-direction: column; gap: .375rem; padding: .75rem; color: inherit; text-decoration: none; background: var(--surface); border: 1px solid var(--line); border-radius: .5rem; }
  .bcard:hover, .bcard:focus-visible { border-color: var(--text); }
  .bcard-num { font-size: .75rem; opacity: .7; }
  .bcard-title { font-size: .875rem; font-weight: 600; line-height: 1.3; overflow-wrap: anywhere; }
  .bcard-labels { display: flex; flex-wrap: wrap; gap: .25rem; }
</style>
