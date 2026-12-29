<script>
  // The Board: the project's tickets (GitHub issues and pull requests), read-only, as a board or a list.
  // GitHub is the source; nothing here is saved, so dragging is off.
  import { Kanban, Willow, WillowDark } from '@svar-ui/svelte-kanban';
  import BoardCard from './BoardCard.svelte';
  import { desk } from './lib/store.svelte.js';

  const SAMPLE = {
    configured: true, repo: 'ejemplo/proyecto',
    columns: [{ id: 'open', label: 'Abiertos' }, { id: 'review', label: 'En revisión' }, { id: 'done', label: 'Cerrados' }],
    cards: [
      { id: 836, column: 'done', kind: 'issue', title: 'La tarjeta abre con un resumen', labels: ['kind:feat'], url: '#' },
      { id: 842, column: 'open', kind: 'issue', title: 'Board con vista de tablero y de lista', labels: ['kind:feat'], url: '#' },
      { id: 843, column: 'open', kind: 'issue', title: 'La app pasa a la dirección principal', labels: ['kind:feat'], url: '#' },
      { id: 851, column: 'review', kind: 'pr', title: 'feat(desk): settings and model scales in the app', labels: [], url: '#' },
    ],
  };

  let data = $state(null);
  let error = $state('');
  let view = $state(localStorage.getItem('desk.board.view') || 'board');
  let column = $state('open');
  // The mode is <html data-theme>, set by static/app-mode.js from the person's pick or the system.
  const isDark = () => document.documentElement.dataset.theme === 'dark';
  let dark = $state(isDark());
  let wide = $state(matchMedia('(min-width: 64rem)').matches);
  $effect(() => {
    const m = new MutationObserver(() => (dark = isDark()));
    m.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    const w = matchMedia('(min-width: 64rem)');
    const b = () => (wide = w.matches);
    w.addEventListener('change', b);
    return () => { m.disconnect(); w.removeEventListener('change', b); };
  });
  $effect(() => localStorage.setItem('desk.board.view', view));

  async function load() {
    error = '';
    if (desk.proto) { data = SAMPLE; return; }
    try {
      const res = await fetch('/app/api/board', { credentials: 'same-origin' });
      if (!res.ok) throw new Error(String(res.status));
      data = await res.json();
    } catch (e) { error = e.message; }
  }
  load();

  const cards = $derived((data?.cards ?? []).map((c) => ({ ...c, label: c.title })));
  const count = (id) => cards.filter((c) => c.column === id).length;
  const columns = $derived((data?.columns ?? []).map((c) => ({ ...c, label: `${c.label} · ${count(c.id)}` })));
  const showBoard = $derived(wide && view === 'board');
  const order = (c) => (data?.columns ?? []).findIndex((x) => x.id === c.column);
  const rows = $derived(showBoard ? [] : wide ? [...cards].sort((a, b) => order(a) - order(b)) : cards.filter((c) => c.column === column));
  const colName = (id) => data?.columns.find((c) => c.id === id)?.label ?? id;
  // A press anywhere on a ticket, or Enter on it, opens it on GitHub: the Kanban card around the
  // link takes the edges and the keyboard, so it hands them to the link.
  function openTicket(e) {
    if (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') return;
    const card = e.target.closest?.('.wx-card');
    if (!card || e.target.closest('a')) return;
    const link = card.querySelector('a[href]');
    if (!link) return;
    e.preventDefault();
    window.open(link.href, '_blank', 'noopener');
  }
</script>

<div class="board-page">
  <div class="board-head">
    <p class="lede">{data?.repo ? `Issues y pull requests de ${data.repo}. Se abren en GitHub.` : 'Los tickets del proyecto en GitHub.'}</p>
    {#if wide}
      <div class="join" role="group" aria-label="Vista">
        <button class="btn btn-sm join-item" aria-pressed={view === 'board'} onclick={() => (view = 'board')}>Tablero</button>
        <button class="btn btn-sm join-item" aria-pressed={view === 'list'} onclick={() => (view = 'list')}>Lista</button>
      </div>
    {:else if data?.columns}
      <div class="filters" role="group" aria-label="Columna">
        {#each data.columns as c}<button aria-pressed={column === c.id} onclick={() => (column = c.id)}>{c.label} · {count(c.id)}</button>{/each}
      </div>
    {/if}
  </div>

  {#if error}
    <p class="empty" role="status">No se pudo cargar el Board ({error}). <button class="btn btn-sm" onclick={load}>Reintentar</button></p>
  {:else if !data}
    <p class="empty" role="status">Cargando…</p>
  {:else if !data.configured}
    <p class="empty">La mesa todavía no lee los tickets de GitHub. Hace falta indicar el repositorio y un token de solo lectura en la configuración de la mesa.</p>
  {:else if data.error}
    <p class="empty">GitHub no dejó leer {data.repo}{data.error === 'no_access' ? ': el token no tiene acceso' : ' por ahora'}.</p>
  {:else if showBoard}
    <div class="kanban-wrap" role="presentation" onclick={openTicket} onkeydown={openTicket}>
      {#if dark}
        <WillowDark fonts={false}><Kanban {cards} {columns} readonly={true} render={{ fixedColumnWidth: false }} card={{}} cardContent={BoardCard} /></WillowDark>
      {:else}
        <Willow fonts={false}><Kanban {cards} {columns} readonly={true} render={{ fixedColumnWidth: false }} card={{}} cardContent={BoardCard} /></Willow>
      {/if}
    </div>
  {:else}
    <ul class="rows">
      {#each rows as c (c.kind + c.id)}
        <li>
          <a href={c.url} target="_blank" rel="noopener">
            <span class="row-meta">{c.kind === 'pr' ? `PR ${c.id}` : `#${c.id}`}{wide ? ` · ${colName(c.column)}` : ''}</span>
            <strong class="row-title">{c.title}</strong>
            {#if c.labels?.length}<span class="row-tags">{#each c.labels as l}<span class="badge badge-sm badge-ghost">{l}</span>{/each}</span>{/if}
          </a>
        </li>
      {:else}
        <li class="empty">No hay tickets aquí.</li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .board-page { display: flex; flex-direction: column; gap: .75rem; padding-bottom: 1rem; }
  .board-head { padding: 0 1rem; }
  .board-head .filters { padding: 0; border: 0; }
  .kanban-wrap { margin: 0 1rem; }
  .kanban-wrap :global(.wx-board) { padding: 0; }
  /* The board fills the window; each column grows with it up to a readable width. */
  .kanban-wrap :global(.wx-column:not(.wx-collapsed)) { max-width: 26rem; }
  .kanban-wrap :global(.wx-column-header .wx-toggle) { display: none; }
  .kanban-wrap :global(.wx-card) { cursor: pointer; }
  .kanban-wrap :global(.wx-column-header) { padding-left: 1rem; }
  .board-head { display: flex; flex-wrap: wrap; gap: .75rem; align-items: center; justify-content: space-between; }
  .board-head .lede { margin: 0; }
  .join [aria-pressed='true'] { background: var(--text); color: var(--surface); }
  .kanban-wrap { height: calc(100dvh - 9rem); min-height: 24rem; }
  .kanban-wrap :global(.wx-willow-theme), .kanban-wrap :global(.wx-willow-dark-theme) {
    height: 100%;
    font-family: inherit;
    --wx-font-family: inherit;
    --wx-kanban-bg: transparent;
    --wx-background: transparent;
    background: transparent;
    --wx-kanban-column-bg: var(--bg);
    --wx-kanban-card-bg: var(--surface);
    --wx-kanban-border-color: var(--line);
  }
  .row-tags { display: flex; flex-wrap: wrap; gap: .25rem; margin-top: .25rem; }
</style>
