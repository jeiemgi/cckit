<script>
  // On All, the desk a card belongs to, in that desk's colour. Elsewhere nothing: the page is one desk.
  import { onAll, deskOf, tint } from './lib/desks.js';
  let { card } = $props();
  const d = $derived(onAll() ? deskOf(card) : null);
</script>

{#if d}<span class="badge badge-sm desk-badge" {@attach tint(d)} title="Mesa {d.name}"><span class="sr">Mesa </span>{d.name}</span>{/if}
