<script>
  import { desk, inbox, done, pendingOf, roundsBefore, go } from './lib/store.svelte.js';
  import { ago, plural, place } from './lib/text.js';
  import Card from './Card.svelte';
  import { getItem, setItem } from './lib/storage.js';

  let filter = $state('all');
  let collapsed = $state(getItem('desk:side') === 'closed');
  $effect(() => setItem('desk:side', collapsed ? 'closed' : 'open'));

  const tags = $derived([...new Set(inbox().map((c) => c.author))]);
  const list = $derived.by(() => {
    const all = desk.route.view === 'historial' ? done() : inbox();
    if (filter === 'all') return all;
    if (filter === 'review') return all.filter((c) => c.kind !== 'judge_label');
    return all.filter((c) => c.author === filter);
  });
  const open = $derived(desk.route.view === 'c' ? desk.cards.find((c) => c.id === desk.route.id) : null);
  const places = [
    { view: 'inbox', label: 'Bandeja', icon: 'M3 12h5l2 3h4l2-3h5M5 5h14l2 7v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-6z' },
    { view: 'historial', label: 'Historial', icon: 'M12 8v4l3 2M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5' },
    { view: 'ajustes', label: 'Ajustes', icon: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z' },
  ];
  const listView = $derived(desk.route.view === 'c' ? 'inbox' : desk.route.view);
</script>

<div class="shell" class:side-closed={collapsed} class:reading={!!open}>
  <nav class="side" aria-label="Secciones">
    <div class="brand">
      <strong>Mesa</strong>
      <button class="icon-btn" aria-label={collapsed ? 'Abrir menú' : 'Cerrar menú'} title={collapsed ? 'Abrir menú' : 'Cerrar menú'} onclick={() => (collapsed = !collapsed)}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v14H4zM9 5v14" /></svg>
      </button>
    </div>
    {#each places as p}
      <a href={p.view === 'inbox' ? '#/' : `#/${p.view}`} aria-current={listView === p.view ? 'page' : undefined} title={p.label}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d={p.icon} /></svg>
        <span>{p.label}</span>
        {#if p.view === 'inbox' && inbox().length}<em class="dot" aria-label="{inbox().length} esperan">{inbox().length}</em>{/if}
      </a>
    {/each}
    <a href="/" title="Mesa actual" class="classic">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
      <span>Mesa actual</span>
    </a>
  </nav>

  <section class="list" aria-label={listView === 'historial' ? 'Historial' : 'Bandeja'}>
    <header class="list-head">
      <h1>{listView === 'historial' ? 'Historial' : listView === 'ajustes' ? 'Ajustes' : 'Bandeja'}</h1>
      {#if listView === 'inbox'}<p class="lede">{inbox().length ? `${plural(inbox().length, 'tarjeta espera', 'tarjetas esperan')} tu respuesta.` : 'Nada espera tu respuesta.'}</p>{/if}
    </header>
    {#if listView === 'ajustes'}
      <p class="empty">Ajustes pasa a la app en la siguiente etapa. Mientras, está en la <a href="/preferences">mesa actual</a>.</p>
    {:else}
      <div class="filters" role="group" aria-label="Filtrar">
        <button aria-pressed={filter === 'all'} onclick={() => (filter = 'all')}>Todos</button>
        <button aria-pressed={filter === 'review'} onclick={() => (filter = 'review')}>Revisión</button>
        {#each tags as t}<button class="tag" aria-pressed={filter === t} onclick={() => (filter = t)}>{t}</button>{/each}
      </div>
      {#if !desk.loaded && !desk.proto}<p class="empty" role="status">{desk.error ? `No se pudo cargar (${desk.error}).` : 'Cargando…'}</p>{/if}
      <ul class="rows">
        {#each list as c (c.id)}
          {@const left = pendingOf(c).length}
          {@const older = roundsBefore(c).length}
          <li>
            <a href="#/c/{c.id}" aria-current={open?.id === c.id ? 'true' : undefined}>
              <span class="row-top"><span class="who">{place(c)}</span><time datetime={c.created_at}>{ago(c.created_at)}</time></span>
              <strong class="row-title">{c.title}</strong>
              <span class="row-meta">
                {#if left}<span class="need">{c.items.length === 1 ? 'Te toca' : `Te ${left === 1 ? 'falta' : 'faltan'} ${left} de ${c.items.length}`}</span>{:else}<span class="ok">Contestada</span>{/if}
                {#if older}<span class="replaces">reemplaza {plural(older, 'ronda', 'rondas')}</span>{/if}
                <span class="tag-chip">{c.author}</span>
              </span>
            </a>
          </li>
        {:else}
          {#if desk.loaded || desk.proto}<li class="empty">{listView === 'historial' ? 'Aún no hay tarjetas contestadas.' : 'Contestaste todo. Las nuevas aparecen aquí.'}</li>{/if}
        {/each}
      </ul>
    {/if}
  </section>

  <main class="read">
    {#if open}
      {#key open.id}<Card card={open} />{/key}
    {:else}
      <div class="placeholder"><p>Elige una tarjeta de la bandeja.</p></div>
    {/if}
  </main>
</div>
