<script>
  // A card's tags in its header. The reader removes one with its ×, or types a new one and presses Enter.
  import { tagsOf, tagLabel, colorOf, setTags } from './lib/store.svelte.js';
  let { card } = $props();
  let adding = $state(false);
  let value = $state('');
  let error = $state('');
  const tags = $derived(tagsOf(card));

  async function save(next) {
    error = '';
    try { await setTags(card, next); } catch { error = 'No se guardó la etiqueta. Intenta de nuevo.'; }
  }
  function add(e) {
    e.preventDefault();
    const t = tagLabel(value.trim());
    if (!t) { adding = false; return; }
    value = '';
    if (!tags.some((x) => x.toLowerCase() === t.toLowerCase())) save([...tags, t].slice(0, 5));
  }
</script>

<div class="tags" aria-label="Etiquetas">
  {#each tags as t}
    <span class="badge badge-sm tag" data-color={colorOf(t)}>{t}<button type="button" aria-label="Quitar la etiqueta {t}" title="Quitar" onclick={() => save(tags.filter((x) => x !== t))}>×</button></span>
  {/each}
  {#if adding}
    <form onsubmit={add}><input class="input input-bordered input-sm" maxlength="24" placeholder="Nueva etiqueta" aria-label="Nueva etiqueta" bind:value onblur={add} /></form>
  {:else if tags.length < 5}
    <button type="button" class="btn btn-ghost btn-xs" onclick={() => (adding = true)}>+ Etiqueta</button>
  {/if}
  {#if error}<span class="bad" role="alert">{error}</span>{/if}
</div>
