<script>
  // One ticket on the Board: its number, title and labels; the link opens it on GitHub.
  let { card } = $props();
</script>

<a class="bcard" href={card.url} target="_blank" rel="noopener">
  <span class="bcard-num">{card.kind === 'pr' ? 'PR' : '#'}{card.kind === 'pr' ? ' ' : ''}{card.id}</span>
  <strong class="bcard-title">{card.label}</strong>
  {#if card.labels?.length}<span class="bcard-labels">{#each card.labels as l}<span class="badge badge-sm badge-ghost">{l}</span>{/each}</span>{/if}
</a>

<style>
  .bcard { display: flex; flex-direction: column; gap: .375rem; padding: .75rem; color: inherit; text-decoration: none; }
  .bcard-num { font-size: .75rem; opacity: .7; }
  .bcard-title { font-size: .875rem; font-weight: 600; line-height: 1.3; }
  .bcard-labels { display: flex; flex-wrap: wrap; gap: .25rem; }
</style>
