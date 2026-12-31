<script>
  // The Board: the project's tickets (GitHub issues and pull requests) by pipeline stage, read-only.
  // Each column is a stage from the desk config; it shows 25 tickets and loads the next 25 when the
  // person scrolls to its end. Columns sit side by side; on a narrow screen they scroll sideways and
  // snap one to a screen (the maintainer's one exception to no sideways scroll, 2026-12-30).
  import BoardCard from './BoardCard.svelte';
  import { desk } from './lib/store.svelte.js';

  const sample = (id, n, kind = 'issue') => Array.from({ length: n }, (_, i) => ({
    id: 900 + i, column: id, kind, title: `Ticket de ejemplo ${i + 1}`, labels: [['kind:feat', 'priority:p1'], ['kind:fix', 'priority:p2', 'risk:high'], ['kind:chore', 'priority:p3', 'area:store'], ['kind:task', 'priority:p0'], []][i % 5],
    closed_at: id === 'done' ? '2026-12-30T00:00:00Z' : null, url: null,
  }));
  const SAMPLE = {
    configured: true, repo: 'ejemplo/proyecto',
    columns: [
      { id: 'decide', label: 'Decidir', total: 2, page: 1, has_more: false, cards: sample('decide', 2) },
      { id: 'ready', label: 'Listo', total: 30, page: 1, has_more: true, cards: sample('ready', 25) },
      { id: 'review', label: 'En revisión', total: 3, page: 1, has_more: false, cards: sample('review', 3, 'pr') },
    ],
  };

  // Each column's icon and colour, read from its id: closed work, review, a decision, or open work.
  const TONE = {
    done: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8 12l3 3 5-6',
    review: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
    decide: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14M12 17h.01',
    open: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2z',
  };
  const tone = (col) => (/done|closed|prod|develop/.test(col.id) ? 'done' : /review|pr/.test(col.id) ? 'review' : /decide/.test(col.id) ? 'decide' : 'open');
  let data = $state(null);
  let error = $state('');
  let loading = $state({});

  async function get(query = '') {
    const res = await fetch(`/app/api/board${query}`, { credentials: 'same-origin' });
    if (!res.ok) throw new Error(String(res.status));
    return res.json();
  }

  async function load() {
    error = '';
    if (desk.proto) { data = structuredClone(SAMPLE); return; }
    try { data = await get(); } catch (e) { error = e.message; }
  }
  load();

  // The next page of one column, once at a time.
  async function more(col) {
    if (!col.has_more || loading[col.id]) return;
    loading[col.id] = true;
    try {
      if (desk.proto) {
        col.cards = [...col.cards, ...sample(col.id, 5).map((c, i) => ({ ...c, id: 950 + i }))];
        col.has_more = false;
        return;
      }
      const r = await get(`?stage=${encodeURIComponent(col.id)}&page=${col.page + 1}`);
      if (!r.column) { col.has_more = false; return; }
      const have = new Set(col.cards.map((c) => c.kind + c.id));
      col.cards = [...col.cards, ...r.column.cards.filter((c) => !have.has(c.kind + c.id))];
      col.page = r.column.page;
      col.has_more = r.column.has_more;
    } catch {
      col.has_more = false;
    } finally {
      loading[col.id] = false;
    }
  }

  // Loads the next page when the end of a column comes into view inside its own scroll.
  function atEnd(node, col) {
    const io = new IntersectionObserver((seen) => { if (seen.some((s) => s.isIntersecting)) more(col); }, { root: node.parentElement, rootMargin: '200px' });
    io.observe(node);
    return { destroy: () => io.disconnect() };
  }
</script>

<div class="board-page">
  <div class="board-head">
    <p class="lede">{data?.repo ? `Tickets de ${data.repo} por etapa. Se abren en GitHub.` : 'Los tickets del proyecto en GitHub, por etapa.'}</p>
    {#if data?.configured && !data.error}<button class="btn btn-sm btn-ghost" onclick={load}>Actualizar</button>{/if}
  </div>

  {#if error}
    <p class="empty" role="status">No se pudo cargar el Board ({error}). <button class="btn btn-sm" onclick={load}>Reintentar</button></p>
  {:else if !data}
    <p class="empty" role="status">Cargando…</p>
  {:else if !data.configured}
    <p class="empty">La mesa todavía no lee los tickets de GitHub. Hace falta indicar el repositorio y una llave de GitHub en la configuración de la mesa.</p>
  {:else if data.error}
    <p class="empty">GitHub no dejó leer {data.repo}{data.error === 'no_access' ? ': la llave no tiene acceso' : ' por ahora'}.</p>
  {:else}
    <div class="stages" role="list" aria-label="Etapas">
      {#each data.columns as col (col.id)}
        <section class="stage" role="listitem" aria-labelledby={`stage-${col.id}`}>
          <h2 class="stage-head" id={`stage-${col.id}`}><span class="stage-name"><svg class="stage-icon tone-{tone(col)}" viewBox="0 0 24 24" aria-hidden="true"><path d={TONE[tone(col)]} /></svg>{col.label}</span> <span class="badge badge-sm badge-ghost">{col.total}</span></h2>
          <ul class="stage-list">
            {#each col.cards as c (c.kind + c.id)}
              <li><BoardCard card={c} /></li>
            {:else}
              <li class="stage-empty">Nada en esta etapa.</li>
            {/each}
            {#if col.has_more}
              <li class="stage-more" use:atEnd={col}>
                <button class="btn btn-sm btn-ghost" disabled={loading[col.id]} onclick={() => more(col)}>{loading[col.id] ? 'Cargando…' : `Ver más (${col.total - col.cards.length})`}</button>
              </li>
            {/if}
          </ul>
        </section>
      {/each}
    </div>
  {/if}
</div>

<style>
  /* The head and the columns form one block, centred in its container: it is as wide as its columns. */
  .board-page { display: flex; flex-direction: column; gap: .75rem; padding-bottom: 1rem; min-height: 0; width: fit-content; max-width: 100%; margin-inline: auto; }
  .board-head { display: flex; flex-wrap: wrap; gap: .75rem; align-items: center; justify-content: space-between; padding: 0 1rem; }
  .board-head .lede { margin: 0; }
  /* Columns side by side; each scrolls on its own, so a long stage never pushes the others down. */
  .stages {
    display: grid; grid-auto-flow: column; grid-auto-columns: minmax(16rem, 22rem); gap: .75rem;
    overflow-x: auto; padding: 0 1rem .5rem; height: calc(100dvh - 9rem); min-height: 24rem;
    scroll-padding-inline: 1rem;
  }
  .stage { display: flex; flex-direction: column; min-height: 0; background: var(--bg); border: 1px solid var(--line); border-radius: .75rem; }
  .stage-name { display: inline-flex; align-items: center; gap: .375rem; }
  .stage-icon { width: 1rem; height: 1rem; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
  .tone-done { color: color-mix(in oklab, var(--color-secondary) 80%, var(--text)); }
  .tone-review { color: var(--focus); }
  .tone-decide { color: var(--warn); }
  .tone-open { color: var(--ok); }
  .stage-head { display: flex; align-items: center; justify-content: space-between; gap: .5rem; margin: 0; padding: .75rem 1rem; font-size: .875rem; font-weight: 600; border-bottom: 1px solid var(--line); }
  .stage-list { list-style: none; margin: 0; padding: .5rem; display: flex; flex-direction: column; gap: .5rem; overflow-y: auto; overscroll-behavior: contain; flex: 1; min-height: 0; }
  .stage-empty { padding: .75rem; font-size: .875rem; opacity: .7; }
  .stage-more { display: flex; justify-content: center; padding: .25rem 0 .5rem; }
  /* Phone: one stage to a screen, snapping as the person swipes. */
  @media (max-width: 40rem) {
    .stages { grid-auto-columns: calc(100% - 2rem); scroll-snap-type: x mandatory; height: calc(100dvh - 17rem); }
    .stage { scroll-snap-align: start; }
  }
</style>
