<script>
  import { desk, inbox, done, drafts, pendingOf, roundsBefore, isDirty, go, allCards, loadHistory, likelyReplaced, newerPlan, markReplaced, tagsOf, colorOf, allTags, setColor, TAG_COLORS } from './lib/store.svelte.js';
  import { ago, plural, place } from './lib/text.js';
  import Card from './Card.svelte';
  import { getItem, setItem } from './lib/storage.js';

  let filter = $state('all');
  let collapsed = $state(getItem('desk:side') === 'closed');
  $effect(() => setItem('desk:side', collapsed ? 'closed' : 'open'));

  const base = $derived(listView === 'historial' ? done() : listView === 'borradores' ? drafts() : inbox());
  const tags = $derived([...new Set(base.flatMap(tagsOf))]);
  const list = $derived.by(() => {
    const all = base;
    if (filter === 'all') return all;
    if (filter === 'review') return all.filter((c) => c.kind !== 'judge_label');
    return all.filter((c) => tagsOf(c).includes(filter));
  });
  const open = $derived(desk.route.view === 'c' ? allCards().find((c) => c.id === desk.route.id) : null);
  const icons = {
    board: 'M4 4h5v16H4zM10 4h5v10h-5zM16 4h4v7h-4z',
    inbox: 'M3 12h5l2 3h4l2-3h5M5 5h14l2 7v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-6z',
    borradores: 'M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8zM14 3v5h5M9 13h6M9 17h4',
    historial: 'M12 8v4l3 2M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5',
    ajustes: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  };
  const groups = $derived([
    { label: 'Tickets', places: [{ view: 'board', label: 'Board' }] },
    { label: desk.me.project || 'Proyecto', places: [
      { view: 'inbox', label: 'Pendientes', count: inbox().length },
      { view: 'borradores', label: 'Borradores', count: 0 },
      { view: 'historial', label: 'Historial', count: 0 },
    ] },
  ]);
  const titles = { inbox: 'Pendientes', borradores: 'Borradores', historial: 'Historial', ajustes: 'Ajustes', board: 'Board' };
  let menu = $state(false);
  const listView = $derived(desk.route.view === 'c' ? desk.list : desk.route.view);
  $effect(() => { if (listView === 'historial' && !desk.history.loaded && !desk.history.loading) loadHistory().catch(() => {}); });
  let searchTimer;
  function search(e) {
    desk.history.q = e.currentTarget.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => loadHistory().catch(() => {}), 300);
  }
  const colorNames = { gray: 'Gris', blue: 'Azul', green: 'Verde', amber: 'Ámbar', red: 'Rojo', purple: 'Morado', teal: 'Turquesa', pink: 'Rosa' };
  const stateLabel = { sent: 'Enviada', read: 'Leída', closed: 'Cerrada', your_turn: 'Te toca', replaced: 'Reemplazada' };
</script>

<div class="shell" class:side-closed={collapsed} class:reading={!!open}>
  <nav class="side" aria-label="Secciones">
    <div class="brand">
      <strong>Mesa</strong>
      <button class="icon-btn" aria-label={collapsed ? 'Abrir menú' : 'Cerrar menú'} title={collapsed ? 'Abrir menú' : 'Cerrar menú'} onclick={() => (collapsed = !collapsed)}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v14H4zM9 5v14" /></svg>
      </button>
    </div>
    {#each groups as g}
      <p class="group">{g.label}</p>
      {#each g.places as p}
        <a href={p.view === 'inbox' ? '#/' : `#/${p.view}`} aria-current={listView === p.view ? 'page' : undefined} title={p.label}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d={icons[p.view]} /></svg>
          <span>{p.label}</span>
          {#if p.count}<em class="dot" aria-label="{p.count} esperan">{p.count}</em>{/if}
        </a>
      {/each}
    {/each}
    <hr class="sep" />
    <a href="#/ajustes" aria-current={listView === 'ajustes' ? 'page' : undefined} title="Ajustes">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d={icons.ajustes} /></svg>
      <span>Ajustes</span>
    </a>
    <div class="account">
      <button class="account-btn" aria-expanded={menu} aria-haspopup="menu" onclick={() => (menu = !menu)} title="Cuenta">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0" /></svg>
        <span>Cuenta</span>
      </button>
      {#if menu}
        <div class="account-menu" role="menu">
          {#if desk.me.role}<p class="who-am-i">Sesión: {desk.me.role}</p>{/if}
          <a role="menuitem" href="/">Mesa actual</a>
          <form method="post" action="/logout"><input type="hidden" name="csrf" value={desk.me.logout_csrf} /><button role="menuitem" type="submit">Cerrar sesión</button></form>
        </div>
      {/if}
    </div>
  </nav>

  <section class="inbox" aria-label={titles[listView]}>
    <header class="list-head">
      <h1>{titles[listView]}</h1>
      {#if listView === 'inbox'}<p class="lede">{inbox().length ? `${plural(inbox().length, 'tarjeta espera', 'tarjetas esperan')} tu decisión.` : 'Nada espera tu decisión.'}</p>{/if}
      {#if listView === 'historial'}
        <label class="input input-bordered w-full mt-3"><span class="sr">Buscar</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4" /></svg><input type="search" placeholder="Buscar por título" value={desk.history.q} oninput={search} /></label>
      {/if}
      {#if listView === 'borradores'}<p class="lede">Planes que ya contestaste y siguen abiertos hasta que el agente los pase a tickets.</p>{/if}
    </header>
    {#if listView === 'board'}
      <p class="empty">El Board mostrará los issues del proyecto en GitHub, como tablero y como lista. Falta conectar la mesa a GitHub para leerlos.</p>
    {:else if listView === 'ajustes'}
      <div class="settings">
        <h2 class="set-title">Etiquetas</h2>
        <p class="lede">El color de cada etiqueta, en los filtros y en cada tarjeta. Los agentes ponen etiquetas al crear una tarjeta; tú las cambias desde la tarjeta.</p>
        <div class="set-card">
          {#each allTags() as t}
            <fieldset class="tag-color">
              <legend><span class="tag-chip" data-color={colorOf(t)}>{t}</span></legend>
              {#each TAG_COLORS as col}
                <label class="swatch" data-color={col} title={colorNames[col]}><input type="radio" name="color-{t}" value={col} checked={colorOf(t) === col} onchange={() => setColor(t, col)} /><span class="sr-only">{colorNames[col]}</span></label>
              {/each}
            </fieldset>
          {:else}
            <p class="empty">Todavía ninguna tarjeta tiene etiquetas.</p>
          {/each}
        </div>
        <p class="lede">El resto de Ajustes pasa a la app en la siguiente etapa. Mientras, está en la <a href="/preferences">mesa actual</a>.</p>
      </div>
    {:else}
      <div class="filters" role="group" aria-label="Filtrar">
        <button aria-pressed={filter === 'all'} onclick={() => (filter = 'all')}>Todos</button>
        <button aria-pressed={filter === 'review'} onclick={() => (filter = 'review')}>Revisión</button>
        {#each tags as t}<button class="tag" data-color={colorOf(t)} aria-pressed={filter === t} onclick={() => (filter = t)}>{t}</button>{/each}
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
                {#if listView === 'historial'}<span class="ok">{stateLabel[c.state] ?? 'Contestada'}</span>{:else if left}<span class="need">{c.items.length === 1 ? 'Te toca' : `Te ${left === 1 ? 'falta' : 'faltan'} ${left} de ${c.items.length}`}</span>{:else}<span class="ok">Contestada</span>{/if}
                {#if c.items.some((it) => isDirty(c, it.id))}<span class="unsent">{plural(c.items.filter((it) => isDirty(c, it.id)).length, 'guardada', 'guardadas')} sin enviar</span>{/if}
                {#if older}<span class="replaces">reemplaza {plural(older, 'ronda', 'rondas')}</span>{/if}
                {#each tagsOf(c) as t}<span class="tag-chip" data-color={colorOf(t)}>{t}</span>{/each}
              </span>
            </a>
          </li>
        {:else}
          {#if desk.loaded || desk.proto}<li class="empty">{listView === 'historial' ? (desk.history.q ? 'Ninguna tarjeta coincide.' : desk.history.loaded ? 'Aún no hay tarjetas contestadas.' : 'Cargando…') : listView === 'borradores' ? 'No hay planes en borrador.' : 'Contestaste todo. Las nuevas aparecen aquí.'}</li>{/if}
        {/each}
      </ul>
      {#if listView === 'borradores' && likelyReplaced().length}
        <section class="replaced-box" aria-labelledby="replaced-h">
          <h2 id="replaced-h">Parecen reemplazados</h2>
          <p class="lede">Llegó un plan más nuevo del mismo hilo. Confirma y el viejo pasa a Historial con un enlace al nuevo. Nada se cierra solo.</p>
          <ul class="rows">
            {#each likelyReplaced() as c (c.id)}
              {@const newer = newerPlan(c)}
              <li class="replaced-row">
                <a href="#/c/{c.id}"><strong class="row-title">{c.title}</strong><span class="row-meta">Lo reemplaza: {newer.title}</span></a>
                <span class="replaced-actions">
                  <button class="btn btn-sm btn-primary" onclick={() => markReplaced(c, newer).catch((e) => (desk.error = e.message))}>Sí, ya no aplica</button>
                  <a class="btn btn-sm" href="#/c/{newer.id}">Ver el nuevo</a>
                </span>
              </li>
            {/each}
          </ul>
        </section>
      {/if}
      {#if listView === 'historial' && desk.history.next}
        <p class="more"><button class="btn" disabled={desk.history.loading} onclick={() => loadHistory(true)}>{desk.history.loading ? 'Cargando…' : 'Cargar más'}</button></p>
      {/if}
    {/if}
  </section>

  <main class="read">
    {#if open}
      {#key open.id}<Card card={open} />{/key}
    {:else}
      <div class="placeholder"><p>Elige una tarjeta de la lista.</p></div>
    {/if}
  </main>
</div>
