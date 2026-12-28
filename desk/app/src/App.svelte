<script>
  import { desk, inbox, done, drafts, pendingOf, roundsBefore, isDirty, go, allCards, loadHistory, likelyReplaced, newerPlan, markReplaced, tagsOf, colorOf } from './lib/store.svelte.js';
  import { ago, plural, place } from './lib/text.js';
  import Card from './Card.svelte';
  import Settings from './Settings.svelte';
  import { getItem, setItem } from './lib/storage.js';

  let filter = $state('all');
  // The list column's width on a desk screen: dragged by its border, kept between visits.
  const LIST_MIN = 280, LIST_MAX = 640;
  const clampW = (w) => Math.min(LIST_MAX, Math.max(LIST_MIN, Math.round(w)));
  let listW = $state(clampW(Number(getItem('desk:list-w')) || 384));
  let shellEl;
  $effect(() => { shellEl?.style.setProperty('--list-w', `${listW}px`); setItem('desk:list-w', String(listW)); });
  function dragList(e) {
    if (e.button !== 0) return;
    const start = e.clientX, from = listW, el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const move = (ev) => (listW = clampW(from + ev.clientX - start));
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  }
  function keyList(e) {
    const step = e.shiftKey ? 64 : 16;
    if (e.key === 'ArrowLeft') listW = clampW(listW - step);
    else if (e.key === 'ArrowRight') listW = clampW(listW + step);
    else if (e.key === 'Home') listW = LIST_MIN;
    else if (e.key === 'End') listW = LIST_MAX;
    else return;
    e.preventDefault();
  }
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
    mas: 'M5 12h.01M12 12h.01M19 12h.01',
    perfil: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0',
    inbox: 'M3 12h5l2 3h4l2-3h5M5 5h14l2 7v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-6z',
    borradores: 'M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8zM14 3v5h5M9 13h6M9 17h4',
    historial: 'M12 8v4l3 2M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5',
    ajustes: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  };
  const groups = $derived([
    { label: 'Tickets', places: [{ view: 'board', label: 'Board' }] },
    { label: desk.me.project || 'Proyecto', places: [
      { view: 'inbox', label: 'Pendientes', phone: 'Bandeja', count: inbox().length },
      { view: 'borradores', label: 'Borradores', count: 0 },
      { view: 'historial', label: 'Historial', count: 0 },
    ] },
  ]);
  const titles = { mas: 'Más', perfil: 'Perfil', inbox: 'Pendientes', borradores: 'Borradores', historial: 'Historial', ajustes: 'Ajustes', board: 'Board' };
  let menu = $state(false);
  const listView = $derived(desk.route.view === 'c' ? desk.list : desk.route.view);
  $effect(() => { if (listView === 'historial' && !desk.history.loaded && !desk.history.loading) loadHistory().catch(() => {}); });
  let searchTimer;
  function search(e) {
    desk.history.q = e.currentTarget.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => loadHistory().catch(() => {}), 300);
  }
  const colorNames = { gray: 'Gris', blue: 'Azul', green: 'Verde', amber: 'Ámbar', purple: 'Morado', teal: 'Turquesa', pink: 'Rosa' };
  const stateLabel = { sent: 'Enviada', read: 'Leída', closed: 'Cerrada', your_turn: 'Te toca', replaced: 'Reemplazada' };
</script>

<div class="shell" bind:this={shellEl} class:side-closed={collapsed} class:reading={!!open} class:wide={!open && (listView === 'board' || listView === 'ajustes')} class:narrow-page={listView === 'ajustes'}>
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
        <a class="nav-{p.view}" href={p.view === 'inbox' ? '#/' : `#/${p.view}`} aria-current={listView === p.view ? 'page' : undefined} title={p.label}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d={icons[p.view]} /></svg>
          {#if p.phone}<span class="desk-only">{p.label}</span><span class="phone-only">{p.phone}</span>{:else}<span>{p.label}</span>{/if}
          {#if p.count}<em class="dot" aria-label="{p.count} esperan">{p.count}</em>{/if}
        </a>
      {/each}
    {/each}
    <a class="phone-only nav-mas" href="#/mas" aria-current={['mas', 'perfil', 'historial', 'ajustes'].includes(listView) ? 'page' : undefined} title="Más">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d={icons.mas} /></svg>
      <span>Más</span>
    </a>
    <hr class="sep" />
    <a class="nav-ajustes" href="#/ajustes" aria-current={listView === 'ajustes' ? 'page' : undefined} title="Ajustes">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d={icons.ajustes} /></svg>
      <span>Ajustes</span>
    </a>
    <div class="account desk-only">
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
      <h1>{#if listView === 'inbox'}<span class="desk-only">Pendientes</span><span class="phone-only">Bandeja</span>{:else}{titles[listView]}{/if}</h1>
      {#if listView === 'inbox'}<p class="lede">{inbox().length ? `${plural(inbox().length, 'tarjeta espera', 'tarjetas esperan')} tu decisión.` : 'Nada espera tu decisión.'}</p>{/if}
      {#if listView === 'historial'}
        <label class="input input-bordered w-full mt-3"><span class="sr">Buscar</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4" /></svg><input type="search" placeholder="Buscar por título" value={desk.history.q} oninput={search} /></label>
      {/if}
      {#if listView === 'borradores'}<p class="lede">Planes que ya contestaste y siguen abiertos hasta que el agente los pase a tickets.</p>{/if}
    </header>
    {#if listView === 'mas'}
      <ul class="more-list">
        {#each [['historial', 'Historial', 'Todo lo que ya contestaste o se cerró'], ['ajustes', 'Ajustes', 'Proyecto, apariencia, etiquetas, agentes y modelos'], ['perfil', 'Perfil', 'Tu sesión']] as [v, l, d]}
          <li><a href="#/{v}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d={icons[v]} /></svg><span><strong>{l}</strong><small>{d}</small></span><svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg></a></li>
        {/each}
      </ul>
    {:else if listView === 'perfil'}
      <div class="settings">
        <h2 class="set-title">Sesión</h2>
        <div class="set-card">
          {#if desk.me.role}<p class="meta">Rol: {desk.me.role}</p>{/if}
          <p class="save-row"><a class="btn" href="/">Abrir la mesa actual</a></p>
          <form method="post" action="/logout" class="save-row"><input type="hidden" name="csrf" value={desk.me.logout_csrf} /><button class="btn btn-error btn-outline" type="submit">Cerrar sesión</button></form>
        </div>
      </div>
    {:else if listView === 'board'}
      {#await import('./Board.svelte')}<p class="empty" role="status">Cargando…</p>{:then m}<m.default />{/await}
    {:else if listView === 'ajustes'}
      <Settings />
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

  <div class="resizer" role="separator" aria-orientation="vertical" aria-label="Ancho de la lista" title="Arrastra para cambiar el ancho" tabindex="0" aria-valuemin={LIST_MIN} aria-valuemax={LIST_MAX} aria-valuenow={listW} onpointerdown={dragList} onkeydown={keyList} ondblclick={() => (listW = 384)}></div>

  <main class="read">
    {#if open}
      {#key open.id}<Card card={open} />{/key}
    {:else}
      <div class="placeholder"><p>Elige una tarjeta de la lista.</p></div>
    {/if}
  </main>
</div>
