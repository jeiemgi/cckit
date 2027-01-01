<script>
  import { notify, desk, inbox, done, drafts, pendingOf, roundsBefore, toSend, go, allCards, loadHistory, likelyReplaced, newerPlan, markReplaced, tagsOf, tagKey, colorOf, ensureFull, switchDesk, postponedCards, postpone, quickOptions, quickGroups, undoQuick, flushAllQuick, notices, quickAnswer, SEEN } from './lib/store.svelte.js';
  import QuickAnswer from './QuickAnswer.svelte';
  import { ago, plural, place, dayName } from './lib/text.js';
  import Card from './Card.svelte';
  import Chat from './Chat.svelte';
  import Settings from './Settings.svelte';
  import { getItem, setItem } from './lib/storage.js';
  import { alignHeads } from './lib/align.js';
  import { tick } from 'svelte';

  // The list's filter: everything, cards to review, cards with no tag, cards with any tag, or cards that
  // carry every tag in `picks` (tags combine: each one picked narrows the list).
  let filter = $state('all');
  let picks = $state([]);
  // Rows chosen for a bulk action (Pendientes and Avisos); ids that left the list drop out by themselves.
  let chosen = $state([]);
  // The postponed footer: folded at the bottom of the list, open over it until a press outside or Escape.
  let laterOpen = $state(false);
  let laterEl = $state(null);
  const closeLater = (e) => { if (laterOpen && laterEl && !laterEl.contains(e.target)) laterOpen = false; };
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

  const base = $derived(listView === 'historial' ? done() : listView === 'borradores' ? drafts() : listView === 'avisos' ? notices() : inbox());
  // Tag filters: one per tag whatever its case, most used first. The first few are chips on one line;
  // the rest sit behind "Más". A tag picked from "Más" takes the last chip's place.
  const TOP_TAGS = 1;
  const tags = $derived.by(() => {
    const m = new Map();
    for (const c of base) for (const t of tagsOf(c)) {
      const k = tagKey(t);
      const e = m.get(k) ?? { key: k, label: t, n: 0 };
      e.n++;
      m.set(k, e);
    }
    return [...m.values()].sort((a, b) => b.n - a.n || a.label.localeCompare(b.label));
  });
  // The chips on the line: the tags picked, or the most used one while none is.
  const chips = $derived(picks.length ? picks.map((k) => tags.find((t) => t.key === k) ?? { key: k, label: k, n: 0 }) : tags.slice(0, TOP_TAGS));
  const untagged = $derived(base.filter((c) => !tagsOf(c).length).length);
  function pick(f) {
    filter = f;
    picks = [];
    document.activeElement?.blur?.();
  }
  // Picking a tag adds it to the ones picked, picking it again takes it out; the menu stays open.
  function toggleTag(k) {
    picks = picks.includes(k) ? picks.filter((x) => x !== k) : [...picks, k];
    filter = picks.length ? 'tags' : 'all';
  }
  const list = $derived.by(() => {
    const all = base;
    if (filter === 'review') return all.filter((c) => c.kind !== 'judge_label');
    if (filter === 'none') return all.filter((c) => !tagsOf(c).length);
    if (filter === 'any') return all.filter((c) => tagsOf(c).length);
    if (filter === 'tags') return all.filter((c) => picks.every((k) => tagsOf(c).some((t) => tagKey(t) === k)));
    return all;
  });
  const picked = $derived(list.filter((c) => chosen.includes(c.id)));
  const bulk = $derived(listView === 'inbox' || listView === 'avisos');
  // The one-press answers every chosen row shares, or null: only alike rows are answered together.
  const common = $derived.by(() => {
    const keys = picked.map((c) => (quickOptions(c) || []).join('\u0000'));
    return keys[0] && keys.every((k) => k === keys[0]) ? quickOptions(picked[0]) : null;
  });
  function tomorrow() {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  async function postponeChosen() {
    const until = tomorrow();
    const cards = picked;
    chosen = [];
    try { await Promise.all(cards.map((c) => postpone(c, until))); notify(cards.length === 1 ? 'Tarjeta pospuesta a mañana.' : `${cards.length} tarjetas pospuestas a mañana.`); } catch (e) { desk.error = `No se pudo posponer (${e.message}).`; }
  }
  const open = $derived(desk.route.view === 'c' ? allCards().find((c) => c.id === desk.route.id) : null);
  // The inbox carries summaries: the opened card is read whole before it is shown.
  let openError = $state('');
  $effect(() => {
    if (open?.full !== false) return;
    openError = '';
    ensureFull(open).catch((e) => { openError = `No se pudo abrir la tarjeta (${e.message}).`; });
  });

  // Scroll is kept per list and per card, so back and forward return to where the person was. On a
  // desk screen the list and the card scroll inside their panes; on a phone the page scrolls.
  let inboxEl = $state(), readEl = $state();
  const scrollMemo = {};
  const scrollKey = $derived(open ? `c:${open.id}` : listView);
  const scrollerFor = (el) => (el && el.scrollHeight > el.clientHeight && getComputedStyle(el).overflowY !== 'visible' ? el : document.scrollingElement);
  const scroller = () => scrollerFor(open ? readEl : inboxEl);
  $effect(() => {
    const key = scrollKey;
    tick().then(() => { const el = scroller(); if (el) el.scrollTop = scrollMemo[key] ?? 0; });
  });
  $effect(() => {
    const save = () => { scrollMemo[scrollKey] = scroller()?.scrollTop ?? 0; };
    addEventListener('scroll', save, { capture: true, passive: true });
    return () => removeEventListener('scroll', save, { capture: true });
  });
  const icons = {
    board: 'M4 4h5v16H4zM10 4h5v10h-5zM16 4h4v7h-4z',
    agentes: 'M12 8V4H8M4 12a8 8 0 0 1 8-8M8 12h.01M16 12h.01M6 20h12a2 2 0 0 0 2-2v-6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2z',
    chat: 'M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z',
    mas: 'M5 12h.01M12 12h.01M19 12h.01',
    perfil: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0',
    inbox: 'M3 12h5l2 3h4l2-3h5M5 5h14l2 7v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-6z',
    avisos: 'M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0',
    borradores: 'M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8zM14 3v5h5M9 13h6M9 17h4',
    historial: 'M12 8v4l3 2M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5',
    bringBack: 'M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
    ajustes: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  };
  const groups = $derived([
    // One division: the Board and the project's lists sit together (the maintainer, 2026-12-28).
    { label: desk.me.project || 'Proyecto', places: [
      // Agentes replaces the Board in the rail; the Board lives on as its Etapas screen (#/board still opens).
      { view: 'agentes', label: 'Agentes' },
      ...(desk.me.agent ? [{ view: 'chat', label: 'Chat' }] : []),
      { view: 'inbox', label: 'Pendientes', count: inbox().length },
      { view: 'avisos', label: 'Avisos', count: notices().length },
      { view: 'borradores', label: 'Borradores', count: 0 },
      { view: 'historial', label: 'Historial', count: 0 },
    ] },
  ]);
  const titles = { avisos: 'Avisos', mas: 'Más', perfil: 'Perfil', inbox: 'Pendientes', borradores: 'Borradores', historial: 'Historial', ajustes: 'Ajustes', board: 'Board', agentes: 'Agentes', chat: 'Chat' };
  const listView = $derived(desk.route.view === 'c' ? desk.list : desk.route.view);
  $effect(() => { listView; chosen = []; }); // a choice belongs to the list it was made in
  $effect(() => { if (listView === 'historial' && !desk.history.loaded && !desk.history.loading) loadHistory().catch(() => {}); });
  let searchTimer;
  function search(e) {
    desk.history.q = e.currentTarget.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => loadHistory().catch(() => {}), 300);
  }
  // Desks: one per organization. The switcher shows only when the person may use more than one.
  const desks = $derived(desk.me.desks ?? []);
  const here = $derived(desks.find((d) => d.id === desk.me.desk) ?? desks[0]);
  const initial = (d) => (d?.name || d?.id || '?').trim().charAt(0).toUpperCase();
  // A desk with a logo shows it in place of its coloured initial.
  const logoOf = (d) => (String(d?.logo || '').startsWith('https://') ? d.logo : '');
  // The tab icon follows the current desk's theme icon when the deployment sets one (DESK_THEME_ICONS).
  $effect(() => {
    const u = String(here?.icon || '');
    if (!u.startsWith('https://')) return;
    let link = document.querySelector('link[rel="icon"]');
    if (!link) { link = document.createElement('link'); link.rel = 'icon'; document.head.append(link); }
    if (link.href !== u) link.href = u;
  });
  // The desk's own colour, set through the CSSOM: the page's CSP refuses style attributes.
  const tint = (d) => (el) => {
    for (const [k, v] of [['--desk-c', d.color], ['--desk-t', d.text], ['--desk-c-dark', d.color_dark ?? d.color], ['--desk-t-dark', d.text_dark ?? d.text]]) if (v) el.style.setProperty(k, v);
  };
  let deskError = $state('');
  async function pickDesk(id) {
    deskError = '';
    document.activeElement?.blur?.();
    try { await switchDesk(id); } catch (e) { deskError = `No se pudo cambiar de mesa (${e.message}).`; }
  }
  const colorNames = { gray: 'Gris', blue: 'Azul', green: 'Verde', amber: 'Ámbar', purple: 'Morado', teal: 'Turquesa', pink: 'Rosa' };
  const stateLabel = { sent: 'Enviada', read: 'Leída', closed: 'Cerrada', your_turn: 'Te toca', replaced: 'Reemplazada' };
  // A rail tooltip hides once its icon is clicked, and shows again after the pointer leaves it.
  const tipOff = (e) => e.currentTarget.classList.add('tip-off');
  const tipOn = (e) => e.currentTarget.classList.remove('tip-off');
  // Neighbouring heads end on one line (desktop).
  $effect(() => (shellEl ? alignHeads(shellEl) : undefined));
</script>

<div class="shell" bind:this={shellEl} class:reading={!!open} class:wide={!open && (listView === 'board' || listView === 'agentes' || listView === 'ajustes' || listView === 'chat')} class:narrow-page={listView === 'ajustes'}>
  <!-- Desktop: a 48px icon rail. Each icon names itself in a tooltip on hover and focus. -->
  <nav class="side" aria-label="Secciones">
    <ul class="rail">
      {#if desks.length > 1 && here}
        <li class="dropdown dropdown-right desk-switch">
          <!-- No tooltip: the coloured initial already names the desk, and the menu lists them. -->
          <div tabindex="0" role="button" class="btn btn-ghost btn-square rail-btn" aria-label={`Mesa: ${here.name}. Cambiar de mesa`} aria-haspopup="menu">
            {#if logoOf(here)}<img class="desk-mark desk-logo" src={logoOf(here)} alt="" />{:else}<span class="desk-mark" {@attach tint(here)} aria-hidden="true">{initial(here)}</span>{/if}
          </div>
          <ul tabindex="-1" class="dropdown-content menu popover z-40 w-64" role="menu">
            <li class="menu-title">Mesas</li>
            {#each desks as d (d.id)}
              <li role="none"><button type="button" role="menuitemradio" aria-checked={d.id === here.id} class:menu-active={d.id === here.id} onclick={() => pickDesk(d.id)}>{#if logoOf(d)}<img class="desk-mark desk-mark-sm desk-logo" src={logoOf(d)} alt="" />{:else}<span class="desk-mark desk-mark-sm" {@attach tint(d)} aria-hidden="true">{initial(d)}</span>{/if}<span class="flex-1 truncate">{d.name}</span>{#if d.id === here.id}<svg class="desk-check" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12l5 5 9-10" /></svg>{/if}</button></li>
            {/each}
            {#if deskError}<li class="text-error text-sm px-3 py-1" role="alert">{deskError}</li>{/if}
          </ul>
        </li>
        <li class="rail-sep" role="separator"></li>
      {/if}
      {#each groups as g, gi}
        {#if gi}<li class="rail-sep" role="separator"></li>{/if}
        {#each g.places as p}
          <li class="tooltip tooltip-right" onpointerdown={tipOff} onpointerleave={tipOn} data-tip={p.count ? `${p.label} · ${p.count}` : p.label}>
            <a class="btn btn-ghost btn-square rail-btn" class:rail-on={listView === p.view} href={p.view === 'inbox' ? '#/' : `#/${p.view}`} aria-current={listView === p.view ? 'page' : undefined} aria-label={p.count ? `${p.label}, ${p.count} esperan` : p.label}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d={icons[p.view]} /></svg>
              {#if p.count}<span class="rail-dot" aria-hidden="true"></span>{/if}
            </a>
          </li>
        {/each}
      {/each}
    </ul>
    <ul class="rail rail-end">
      <li class="tooltip tooltip-right" onpointerdown={tipOff} onpointerleave={tipOn} data-tip="Ajustes">
        <a class="btn btn-ghost btn-square rail-btn" class:rail-on={listView === 'ajustes'} href="#/ajustes" aria-current={listView === 'ajustes' ? 'page' : undefined} aria-label="Ajustes"><svg viewBox="0 0 24 24" aria-hidden="true"><path d={icons.ajustes} /></svg></a>
      </li>
      <li class="dropdown dropdown-right dropdown-end">
        <div class="tooltip tooltip-right" onpointerdown={tipOff} onpointerleave={tipOn} data-tip="Cuenta">
          <div tabindex="0" role="button" class="btn btn-ghost btn-square rail-btn" aria-label="Cuenta"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0" /></svg></div>
        </div>
        <ul tabindex="-1" class="dropdown-content menu popover z-40 w-56">
          {#if desk.me.role}<li class="menu-title">Sesión: {desk.me.role}</li>{/if}
          <li><form method="post" action="/logout" class="p-0"><input type="hidden" name="csrf" value={desk.me.logout_csrf} /><button type="submit" class="w-full text-left px-3 py-1.5">Cerrar sesión</button></form></li>
        </ul>
      </li>
    </ul>
  </nav>

  <!-- Phone: daisyUI dock with Bandeja · Board · Borradores · Más; Historial, Ajustes and Perfil live under Más. -->
  <nav class="dock dock-md" aria-label="Secciones">
    {#each [['inbox', '#/', 'Bandeja', inbox().length], ['agentes', '#/agentes', 'Agentes', 0], ['borradores', '#/borradores', 'Borradores', 0], ['mas', '#/mas', 'Más', 0]] as [v, href, label, n]}
      {@const on = v === 'mas' ? ['mas', 'perfil', 'historial', 'ajustes', 'avisos', 'chat'].includes(listView) : listView === v}
      <a {href} class:dock-active={on} aria-current={on ? 'page' : undefined}>
        <span class="indicator"><svg viewBox="0 0 24 24" aria-hidden="true"><path d={icons[v]} /></svg>{#if n}<span class="indicator-item badge badge-warning badge-xs" aria-label="{n} esperan">{n}</span>{/if}</span>
        <span class="dock-label">{label}</span>
      </a>
    {/each}
  </nav>

  <section class="inbox" bind:this={inboxEl} aria-label={titles[listView]}>
    {#if listView !== 'agentes'}
    <header class="list-head">
     <div class="head-in">
      <h1>{#if listView === 'inbox'}<span class="desk-only">Pendientes</span><span class="phone-only">Bandeja</span>{:else}{titles[listView]}{/if}</h1>
      {#if listView === 'inbox'}<p class="lede">{inbox().length ? `${plural(inbox().length, 'tarjeta espera', 'tarjetas esperan')} tu decisión.` : 'Nada espera tu decisión.'}</p>{/if}
      {#if listView === 'historial'}
        <label class="input input-bordered w-full mt-3"><span class="sr">Buscar</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4" /></svg><input type="search" placeholder="Buscar por título" value={desk.history.q} oninput={search} /></label>
      {/if}
      {#if listView === 'avisos'}<p class="lede">{notices().length ? `${plural(notices().length, 'aviso sin ver', 'avisos sin ver')}.` : 'No hay avisos sin ver.'}</p>{/if}
      {#if listView === 'inbox' && notices().length}<p class="lede"><a class="link" href="#/avisos">{plural(notices().length, 'aviso sin ver', 'avisos sin ver')}</a></p>{/if}
      {#if listView === 'borradores'}<p class="lede">Planes que ya contestaste y siguen abiertos hasta que el agente los convierta en issues.</p>{/if}
      {#if !['mas', 'perfil', 'board', 'agentes', 'ajustes', 'chat'].includes(listView)}
      <div class="filters" role="group" aria-label="Filtrar">
        <div class="filter-chips">
        <button class="btn btn-sm rounded-full flex-none" class:btn-neutral={filter === 'all'} class:btn-ghost={filter !== 'all'} aria-pressed={filter === 'all'} onclick={() => pick('all')}>Todos</button>
        <button class="btn btn-sm rounded-full flex-none" class:btn-neutral={filter === 'review'} class:btn-ghost={filter !== 'review'} aria-pressed={filter === 'review'} onclick={() => pick('review')}>Revisión</button>
        {#each chips as t (t.key)}
          <button class="btn btn-sm rounded-full tag-filter" class:btn-neutral={picks.includes(t.key)} class:btn-outline={!picks.includes(t.key)} data-color={colorOf(t.label)} aria-pressed={picks.includes(t.key)} title={t.label} onclick={() => toggleTag(t.key)}><span class="truncate">{t.label}</span></button>
        {/each}
        </div>
        {#if tags.length}
          <div class="dropdown dropdown-end flex-none">
            <div tabindex="0" role="button" class="btn btn-sm rounded-full" class:btn-neutral={filter === 'none' || filter === 'any'} class:btn-ghost={filter !== 'none' && filter !== 'any'} aria-haspopup="menu">{filter === 'none' ? 'Sin etiqueta' : filter === 'any' ? 'Con etiqueta' : 'Etiquetas'}{#if picks.length > 1}<span class="badge badge-sm">{picks.length}</span>{/if}</div>
            <ul tabindex="-1" class="dropdown-content menu popover z-30 w-72 max-h-80 overflow-y-auto flex-nowrap" role="menu">
              <li role="none"><button role="menuitemradio" aria-checked={filter === 'any'} class:menu-active={filter === 'any'} onclick={() => pick(filter === 'any' ? 'all' : 'any')}><span class="badge badge-sm">{base.length - untagged}</span><span>Con etiqueta</span></button></li>
              <li role="none"><button role="menuitemradio" aria-checked={filter === 'none'} class:menu-active={filter === 'none'} onclick={() => pick(filter === 'none' ? 'all' : 'none')}><span class="badge badge-sm">{untagged}</span><span>Sin etiqueta</span></button></li>
              <li class="menu-title">Combinar etiquetas</li>
              {#each tags as t (t.key)}
                <li role="none"><label><input type="checkbox" class="checkbox checkbox-sm" checked={picks.includes(t.key)} onchange={() => toggleTag(t.key)} /><span class="badge badge-sm tag" data-color={colorOf(t.label)}>{t.n}</span><span class="truncate">{t.label}</span></label></li>
              {/each}
            </ul>
          </div>
        {/if}
      </div>
      {/if}
     </div>
    </header>
    {/if}
    {#if listView === 'mas'}
      {#if desks.length > 1}
        <h2 class="set-title px-4 mt-2">Mesa</h2>
        <ul class="menu menu-lg w-full more-list" aria-label="Mesas">
          {#each desks as d (d.id)}
            <li><button type="button" aria-pressed={d.id === here?.id} onclick={() => pickDesk(d.id)}>{#if logoOf(d)}<img class="desk-mark desk-logo" src={logoOf(d)} alt="" />{:else}<span class="desk-mark" {@attach tint(d)} aria-hidden="true">{initial(d)}</span>{/if}<span class="grid flex-1 text-left"><strong>{d.name}</strong>{#if d.id === here?.id}<small class="text-sm opacity-70">Estás aquí</small>{/if}</span></button></li>
          {/each}
          {#if deskError}<li class="text-error text-sm px-4" role="alert">{deskError}</li>{/if}
        </ul>
      {/if}
      <ul class="menu menu-lg w-full more-list">
        {#each [...(desk.me.agent ? [['chat', 'Chat', 'Habla con el agente del proyecto']] : []), ['avisos', `Avisos${notices().length ? ` · ${notices().length}` : ''}`, 'Notas que no preguntan nada; márcalas como vistas'], ['historial', 'Historial', 'Todo lo que ya contestaste o se cerró'], ['ajustes', 'Ajustes', 'Proyecto, apariencia, etiquetas, agentes y modelos'], ['perfil', 'Perfil', 'Tu sesión']] as [v, l, d]}
          <li><a href="#/{v}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d={icons[v]} /></svg><span class="grid flex-1"><strong>{l}</strong><small class="text-sm opacity-70">{d}</small></span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg></a></li>
        {/each}
      </ul>
    {:else if listView === 'perfil'}
      <div class="settings">
        <section class="set-sec">
        <h2 class="set-title">Sesión</h2>
        <div class="card card-border bg-base-100 set-card">
          {#if desk.me.role}<p class="meta">Rol: {desk.me.role}</p>{/if}
          <form method="post" action="/logout" class="save-row"><input type="hidden" name="csrf" value={desk.me.logout_csrf} /><button class="btn" type="submit">Cerrar sesión</button></form>
        </div>
        </section>
      </div>
    {:else if listView === 'chat'}
      <Chat />
    {:else if listView === 'agentes'}
      {#await import('./Agents.svelte')}<p class="empty" role="status">Cargando…</p>{:then m}<m.default />{:catch}<p class="empty" role="alert">No se pudo abrir Agentes. Recarga la página.</p>{/await}
    {:else if listView === 'board'}
      {#await import('./Board.svelte')}<p class="empty" role="status">Cargando…</p>{:then m}<m.default />{:catch}<p class="empty" role="alert">No se pudo abrir el Board. Recarga la página; si sigue igual, la mesa no tiene publicados sus archivos del Board.</p>{/await}
    {:else if listView === 'ajustes'}
      <Settings />
    {:else}
      {#if !desk.loaded && !desk.proto}<p class="empty" role="status">{desk.error ? `No se pudo cargar (${desk.error}).` : 'Cargando…'}</p>{/if}
      {#if bulk}
        {#each quickGroups(list) as g (g[0].id)}
          <div class="same-group">
            <p><strong>{g.length} iguales</strong> · {g[0].title}</p>
            <QuickAnswer cards={g} group />
          </div>
        {/each}
      {/if}
      {#if bulk && list.length}
        <div class="bulk-bar">
          <label><input type="checkbox" class="checkbox checkbox-sm checkbox-primary row-check-all" checked={picked.length === list.length} indeterminate={picked.length > 0 && picked.length < list.length} onchange={(e) => (chosen = e.currentTarget.checked ? list.map((c) => c.id) : [])} /> {picked.length ? `${picked.length} de ${list.length}` : 'Elegir todas'}</label>
          <div class="bulk-actions">
            {#if !picked.length}<span class="meta">Elige varias para contestarlas{listView === 'inbox' ? ' o posponerlas' : ''} juntas.</span>
            {:else}
              {#if common}
                {#each common as o, i (o)}<button type="button" class="btn btn-sm" class:btn-primary={i === 0} onclick={() => { quickAnswer(picked, o); chosen = []; }}>{o === SEEN ? (picked.length === 1 ? 'Marcar como visto' : 'Marcar como vistos') : o}</button>{/each}
              {:else if listView === 'avisos' || picked.length > 1}<span class="tooltip tooltip-bottom" data-tip="Solo se contestan juntas las que tienen las mismas respuestas"><button type="button" class="btn btn-sm" disabled>Contestar juntas</button></span>{/if}
              {#if listView === 'inbox'}<button type="button" class="btn btn-sm btn-ghost" onclick={postponeChosen}>Posponer a mañana</button>{/if}
            {/if}
          </div>
        </div>
      {/if}
      <ul class="rows">
        {#each list as c (c.id)}
          {@const left = pendingOf(c).length}
          {@const older = roundsBefore(c).length}
          <li class="row" class:on={open?.id === c.id}>
            {#if bulk}<input type="checkbox" class="checkbox checkbox-sm checkbox-primary row-check" aria-label="Elegir «{c.title}»" checked={chosen.includes(c.id)} onchange={(e) => (chosen = e.currentTarget.checked ? [...chosen, c.id] : chosen.filter((x) => x !== c.id))} />{/if}
            <div class="row-main">
            <a href="#/c/{c.id}" aria-current={open?.id === c.id ? 'true' : undefined}>
              <span class="row-top"><span class="who">{place(c)}</span><time datetime={c.created_at}>{ago(c.created_at)}</time></span>
              <strong class="row-title">{c.title}</strong>
              <span class="row-meta">
                {#if listView === 'historial'}<span class="ok">{stateLabel[c.state] ?? 'Contestada'}</span>{:else if listView === 'avisos'}<span>Aviso</span>{:else if left}<span class="need">{c.items.length === 1 ? 'Te toca' : `Te ${left === 1 ? 'falta' : 'faltan'} ${left} de ${c.items.length}`}</span>{:else}<span class="ok">Contestada</span>{/if}
                {#if toSend(c)}<span class="unsent">{plural(toSend(c), 'respuesta', 'respuestas')} sin enviar</span>{/if}
                {#if older}<span class="replaces">reemplaza {plural(older, 'ronda', 'rondas')}</span>{/if}
                {#each tagsOf(c) as t}<span class="badge badge-sm tag" data-color={colorOf(t)}>{t}</span>{/each}
              </span>
            </a>
            {#if bulk && (quickOptions(c) || desk.queued[c.id])}<QuickAnswer cards={[c]} />{/if}
            </div>
          </li>
        {:else}
          {#if desk.loaded || desk.proto}<li class="empty"><svg viewBox="0 0 24 24" aria-hidden="true"><path d={icons[listView] ?? icons.inbox} /></svg><span>{filter !== 'all' && base.length ? 'Ninguna tarjeta con este filtro.' : listView === 'historial' ? (desk.history.q ? 'Ninguna tarjeta coincide.' : desk.history.loaded ? 'Aún no hay tarjetas contestadas.' : 'Cargando…') : listView === 'borradores' ? 'No hay planes en borrador.' : listView === 'avisos' ? 'Viste todos los avisos.' : 'Contestaste todo. Las nuevas aparecen aquí.'}</span></li>{/if}
        {/each}
      </ul>
      {#if listView === 'inbox' && postponedCards().length}
        <div class="later" bind:this={laterEl}>
          {#if laterOpen}
            <section id="later-panel" class="later-panel popover" aria-labelledby="later-h">
              <p class="lede">Vuelven solas a Pendientes el día que elegiste; no cuentan como respuesta.</p>
              <ul class="rows">
                {#each postponedCards() as c (c.id)}
                  <li class="later-row">
                    <a href="#/c/{c.id}" aria-current={open?.id === c.id ? 'true' : undefined} onclick={() => (laterOpen = false)}><strong class="row-title">{c.title}</strong><span class="row-meta">Vuelve {dayName(c.postponed.until)}</span></a>
                    <span class="tooltip tooltip-left" data-tip="Traer de vuelta"><button type="button" class="btn btn-ghost btn-square btn-sm" aria-label="Traer de vuelta «{c.title}»" onclick={() => postpone(c, null).catch((e) => (desk.error = e.message))}><svg viewBox="0 0 24 24" aria-hidden="true"><path d={icons.bringBack} /></svg></button></span>
                  </li>
                {/each}
              </ul>
            </section>
          {/if}
          <button type="button" class="later-bar" aria-expanded={laterOpen} aria-controls="later-panel" onclick={() => (laterOpen = !laterOpen)}>
            <span id="later-h">Pospuestas</span><span class="badge badge-sm">{postponedCards().length}</span>
            <svg viewBox="0 0 24 24" aria-hidden="true" class:later-up={!laterOpen}><path d="M6 9l6 6 6-6" /></svg>
          </button>
        </div>
      {/if}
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

  <main class="read" bind:this={readEl}>
    {#if open && open.full === false}
      <div class="placeholder" aria-busy={!openError}>
        {#if openError}<p class="alert alert-error alert-soft">{openError} <button class="btn btn-sm" onclick={() => { openError = ''; ensureFull(open).catch((e) => (openError = `No se pudo abrir la tarjeta (${e.message}).`)); }}>Reintentar</button></p>
        {:else}<h1>{open.title}</h1><p class="loading loading-dots loading-md" aria-label="Cargando la tarjeta"></p>{/if}
      </div>
    {:else if open}
      {#key open.id}<Card card={open} />{/key}
    {:else}
      <div class="placeholder"><p>{listView === 'mas' ? 'Elige una sección del menú.' : list.length ? 'Elige una tarjeta de la lista.' : 'No hay tarjetas en esta lista.'}</p></div>
    {/if}
  </main>
</div>

<svelte:window onpagehide={flushAllQuick} onpointerdown={closeLater} onkeydown={(e) => { if (e.key === 'Escape') laterOpen = false; }} />
{#if Object.keys(desk.queued).length}
  {@const n = Object.keys(desk.queued).length}
  <div class="toast toast-center z-40">
    <div class="alert" role="status">
      <span>{n === 1 ? `Contestaste «${Object.values(desk.queued)[0]}».` : `Contestaste ${n} tarjetas.`} Se envía en unos segundos.</span>
      <button type="button" class="btn btn-sm" onclick={undoQuick}>Deshacer</button>
    </div>
  </div>
{:else if desk.toast}
  <div class="toast toast-center z-40">
    <div class="alert alert-soft" class:alert-success={desk.toast.tone !== 'error'} class:alert-error={desk.toast.tone === 'error'} role={desk.toast.tone === 'error' ? 'alert' : 'status'}><span>{desk.toast.text}</span></div>
  </div>
{:else if desk.error.startsWith('No se envió')}
  <div class="toast toast-center z-40">
    <div class="alert alert-error alert-soft" role="alert"><span>{desk.error}</span><button type="button" class="btn btn-sm btn-ghost" onclick={() => (desk.error = '')}>Cerrar</button></div>
  </div>
{/if}
