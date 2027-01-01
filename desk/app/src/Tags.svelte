<script>
  // A card's tags in its header, and one control for all of it: the button opens a menu with a field that
  // filters the desk's tags (the suggested ones first, then the ones in use). A press, or Enter, puts a tag on
  // the card or takes it off; typing a name no tag has offers to create it, in the same place. The dot of a
  // row changes that tag's colour. Tags are free, within the rules of src/tag-rules.js, which the server
  // checks too; a rule is shown only when a typed tag breaks it.
  import { tagsOf, tagLabel, tagKey, colorOf, setTags, setColor, offeredTags, TAG_COLORS } from './lib/store.svelte.js';
  import { tagProblem, tidyTag, MAX_TAG, MAX_TAGS } from '../../src/tag-rules.js';
  let { card } = $props();
  let open = $state(false);
  let value = $state('');
  let error = $state('');
  let cur = $state(0);
  let painting = $state(null); // the tag whose colours show
  let root = $state(null);
  let field = $state(null);
  const tags = $derived(tagsOf(card));
  const has = (t) => tags.some((x) => tagKey(x) === tagKey(t));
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
  const NAMES = { gray: 'Gris', blue: 'Azul', green: 'Verde', amber: 'Ámbar', purple: 'Morado', teal: 'Turquesa', pink: 'Rosa' };
  const typed = $derived(tidyTag(value));
  // The card's own tags first, then the rest of the desk's, all narrowed by what is typed.
  const list = $derived.by(() => {
    const seen = new Set();
    return [...tags, ...offeredTags()].filter((t) => !seen.has(tagKey(t)) && seen.add(tagKey(t)) && tagKey(t).includes(tagKey(value)));
  });
  const fresh = $derived(typed && !list.some((t) => tagKey(t) === tagKey(typed)) ? typed : '');
  const rows = $derived(list.length + (fresh ? 1 : 0));
  $effect(() => { value; cur = 0; });
  $effect(() => { if (open) field?.focus(); });

  async function save(next) {
    error = '';
    try { await setTags(card, next); } catch { error = 'No se guardó la etiqueta. Intenta de nuevo.'; }
  }
  function toggle(t) {
    if (has(t)) return save(tags.filter((x) => tagKey(x) !== tagKey(t)));
    if (tags.length >= MAX_TAGS) { error = `Una tarjeta lleva hasta ${MAX_TAGS} etiquetas. Quita una para poner otra.`; return; }
    value = '';
    save([...tags, t]);
  }
  function create() {
    const problem = tagProblem(fresh);
    if (problem) { error = WHY[problem]; return; }
    toggle(tagLabel(fresh));
  }
  function close() { open = false; value = ''; error = ''; painting = null; }
  function key(e) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); root?.querySelector('.tag-open')?.focus(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); cur = Math.min(rows - 1, cur + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); cur = Math.max(0, cur - 1); }
    else if (e.key === 'Enter') {
      e.preventDefault();
      if (cur < list.length) toggle(list[cur]); else if (fresh) create();
    }
  }
</script>

<svelte:window onpointerdown={(e) => { if (open && root && !root.contains(e.target)) close(); }} />

<div class="tags" aria-label="Etiquetas" bind:this={root}>
  {#each tags as t}
    <span class="badge badge-sm tag" data-color={colorOf(t)}>{t}<button type="button" aria-label="Quitar la etiqueta {t}" title="Quitar" onclick={() => save(tags.filter((x) => x !== t))}>×</button></span>
  {/each}
  <div class="tag-pick">
    <button type="button" class="btn btn-ghost btn-xs tag-open" aria-haspopup="dialog" aria-expanded={open} onclick={() => (open ? close() : (open = true))}><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12V4h8l10 10-8 8zM7.500 8h.01" /></svg>{tags.length ? 'Etiquetas' : 'Etiquetar'}</button>
    {#if open}
      <div class="tag-menu" role="dialog" aria-label="Etiquetas de la tarjeta">
        <input class="input input-sm" maxlength={MAX_TAG} placeholder="Busca o crea una etiqueta" aria-label="Busca o crea una etiqueta" role="combobox" aria-expanded="true" aria-controls="tag-list" aria-activedescendant={rows ? `tag-row-${cur}` : undefined} bind:this={field} bind:value onkeydown={key} />
        <ul id="tag-list" role="listbox" aria-label="Etiquetas" aria-multiselectable="true">
          {#each list as t, i (tagKey(t))}
            <li class="tag-row" class:cur={i === cur}>
              <button type="button" id="tag-row-{i}" class="tag-opt" role="option" aria-selected={has(t)} onclick={() => toggle(t)} onpointerenter={() => (cur = i)}>
                <span class="tag-check" aria-hidden="true">{#if has(t)}<svg class="ico" viewBox="0 0 24 24"><path d="M5 12l5 5 9-10" /></svg>{/if}</span>
                <span class="badge badge-sm tag" data-color={colorOf(t)}>{t}</span>
              </button>
              <button type="button" class="tag-dot" data-color={colorOf(t)} aria-label="Color de {t}" title="Cambiar el color" aria-expanded={painting === t} onclick={() => (painting = painting === t ? null : t)}></button>
            </li>
            {#if painting === t}
              <li class="tag-paint" role="group" aria-label="Color de {t}">
                {#each TAG_COLORS as col}
                  <button type="button" class="tag-dot" data-color={col} aria-label={NAMES[col]} title={NAMES[col]} aria-pressed={colorOf(t) === col} onclick={() => { setColor(t, col).catch(() => (error = 'No se guardó el color. Intenta de nuevo.')); painting = null; }}></button>
                {/each}
              </li>
            {/if}
          {/each}
          {#if fresh}
            <li class="tag-row" class:cur={cur === list.length}><button type="button" id="tag-row-{list.length}" class="tag-opt" role="option" aria-selected="false" onclick={create} onpointerenter={() => (cur = list.length)}><span class="tag-check" aria-hidden="true">+</span>Crear «{fresh}»</button></li>
          {:else if !list.length}
            <li class="tag-none">Escribe el área del producto para crear una etiqueta.</li>
          {/if}
        </ul>
        {#if error}<p class="bad" role="alert">{error}</p>{/if}
      </div>
    {/if}
  </div>
  {#if error && !open}<span class="bad" role="alert">{error}</span>{/if}
</div>
