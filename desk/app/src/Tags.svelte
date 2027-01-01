<script>
  // A card's tags in its header. The reader removes one with its ×, or adds one: the desk's suggested
  // tags and the ones already in use are offered first, and a new one may be typed. Tags are free, within
  // the rules of src/tag-rules.js, which the server checks too.
  import { tagsOf, tagLabel, tagKey, colorOf, setTags, offeredTags } from './lib/store.svelte.js';
  import { tagProblem, tidyTag, MAX_TAG, MAX_TAGS } from '../../src/tag-rules.js';
  let { card } = $props();
  let adding = $state(false);
  let value = $state('');
  let error = $state('');
  const tags = $derived(tagsOf(card));
  // Why a typed tag is refused, in the reader's words.
  const WHY = {
    short: 'Escribe al menos 2 letras.',
    long: `Una etiqueta tiene hasta ${MAX_TAG} caracteres.`,
    start: 'Empieza con una letra o un número.',
    chars: 'Usa solo letras, números, espacios y . & + / -',
    words: 'Usa de una a tres palabras.',
    number: 'Un número, una versión o una fecha no es una etiqueta: nombra el área del producto.',
    date: 'Una fecha no es una etiqueta: nombra el área del producto.',
    id: 'Un identificador no es una etiqueta: nombra el área del producto.',
  };
  const offered = $derived(offeredTags().filter((t) => !tags.some((x) => tagKey(x) === tagKey(t)) && tagKey(t).includes(tagKey(value))).slice(0, 8));

  async function save(next) {
    error = '';
    try { await setTags(card, next); } catch { error = 'No se guardó la etiqueta. Intenta de nuevo.'; }
  }
  function put(raw) {
    const typed = tidyTag(raw);
    if (!typed) { adding = false; error = ''; return; }
    const problem = tagProblem(typed);
    if (problem) { error = WHY[problem]; return; }
    // A tag the desk already has keeps the desk's spelling, so "api" joins "API".
    const t = offeredTags().find((x) => tagKey(x) === tagKey(typed)) ?? tagLabel(typed);
    value = '';
    adding = false;
    if (!tags.some((x) => tagKey(x) === tagKey(t))) save([...tags, t].slice(0, MAX_TAGS));
  }
  function add(e) {
    e.preventDefault();
    put(value);
  }
  // Leaving the field for one of the offered tags is not leaving the form.
  function left(e) {
    if (e.relatedTarget?.closest?.('.tag-add')) return;
    if (tidyTag(value)) put(value); else { adding = false; error = ''; }
  }
</script>

<div class="tags" aria-label="Etiquetas">
  {#each tags as t}
    <span class="badge badge-sm tag" data-color={colorOf(t)}>{t}<button type="button" aria-label="Quitar la etiqueta {t}" title="Quitar" onclick={() => save(tags.filter((x) => x !== t))}>×</button></span>
  {/each}
  {#if adding}
    <form class="tag-add" onsubmit={add}>
      <!-- svelte-ignore a11y_autofocus -->
      <input class="input input-bordered input-sm" maxlength={MAX_TAG} placeholder="Nueva etiqueta" aria-label="Nueva etiqueta" aria-describedby="tag-rule" autofocus bind:value onblur={left} onkeydown={(e) => { if (e.key === 'Escape') { value = ''; adding = false; error = ''; } }} />
      {#each offered as t}
        <button type="button" class="badge badge-sm tag tag-offer" data-color={colorOf(t)} onclick={() => put(t)}>+ {t}</button>
      {/each}
      <span id="tag-rule" class="hint tag-rule">El área del producto de la que trata la tarjeta, en una a tres palabras. Usa una que ya exista antes de crear otra.</span>
    </form>
  {:else if tags.length < MAX_TAGS}
    <button type="button" class="btn btn-ghost btn-xs" onclick={() => { adding = true; error = ''; }}>+ Etiqueta</button>
  {/if}
  {#if error}<span class="bad" role="alert">{error}</span>{/if}
</div>
