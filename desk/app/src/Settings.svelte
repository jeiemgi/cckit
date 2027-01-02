<script>
  // Ajustes: one section per subject, its title above its card. Each section saves on its own.
  // #/ajustes/escalas opens the model scales page.
  import { desk, allTags, colorOf, setColor, setSuggestions, tagKey, TAG_COLORS, refreshMe, reloadTheme } from './lib/store.svelte.js';
  import { tagProblem, tidyTag, MAX_TAG, MAX_SUGGESTIONS } from '../../src/tag-rules.js';
  import { ago } from './lib/text.js';
  import { onAll } from './lib/desks.js';
  // On All, what belongs to a desk (project, colours, tags) is the first desk's: say which.
  const homeName = $derived((desk.me.desks ?? []).find((d) => d.id === desk.me.home)?.name ?? '');

  let s = $state(null);
  let error = $state('');
  let saved = $state('');
  let project = $state({ name: '', logo: '', favicon: '' });
  let models = $state(null);
  let shown = $state('');
  const sub = $derived(desk.route.id);

  const colorNames = { gray: 'Gris', blue: 'Azul', green: 'Verde', amber: 'Ámbar', red: 'Rojo', purple: 'Morado', teal: 'Turquesa', pink: 'Rosa' };
  const themeNames = { forest: 'Bosque', ocean: 'Océano', grape: 'Uva', graphite: 'Grafito', midnight: 'Medianoche' };
  const roleNames = { judge: 'Juez', build: 'Construcción', mechanical: 'Mecánico' };
  const roleHints = { judge: 'Revisa y califica', build: 'Construye y resuelve', mechanical: 'Tareas repetitivas' };
  const clientNames = { 'claude-code': 'Claude Code', codex: 'Codex', 'grok-build': 'Grok Build' };

  async function call(method, path, body) {
    const res = await fetch(path, { method, credentials: 'same-origin', headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    if (res.status === 401) { location.href = '/login?next=/app'; throw new Error('signed out'); }
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error || `HTTP ${res.status}`);
    return out;
  }
  const flash = (what) => { saved = what; error = ''; setTimeout(() => { if (saved === what) saved = ''; }, 2500); };
  const fail = (e) => { error = e.message; saved = ''; };

  // The desk's suggested tags: offered first when a card is tagged, and read by agents before they tag.
  let newTag = $state('');
  const suggested = $derived(desk.me.tag_suggestions ?? []);
  async function saveSuggested(next) {
    try { await setSuggestions(next); flash('tags'); } catch (e) { fail(e); }
  }
  function addSuggested(e) {
    e.preventDefault();
    const t = tidyTag(newTag);
    if (!t) return;
    if (tagProblem(t)) { fail(new Error('Esa etiqueta no sigue las reglas: nombra un área del producto, en una a tres palabras, sin fechas ni números solos.')); return; }
    newTag = '';
    if (!suggested.some((x) => tagKey(x) === tagKey(t))) saveSuggested([...suggested, t]);
  }

  async function load() {
    if (desk.proto) {
      s = { editable: true, project: { name: 'Mi proyecto', logo: null, favicon: null }, theme: { preset: 'forest', presets: Object.keys(themeNames), colors: { forest: '#166534', ocean: '#1d4ed8', grape: '#6d28d9', graphite: '#27272a', midnight: '#0f766e' } },
        agents: [{ id: 'g1', name: 'Claude Code', since: '2026-12-20T10:00:00Z', last_used_at: '2026-12-27T09:00:00Z' }, { id: 'g2', name: 'Codex', since: '2026-12-21T10:00:00Z', last_used_at: null }], connect_url: '/connect',
        model_choices: { usage: { 'claude-code': ['claude-fable-5-2', 'claude-opus-5-6', 'claude-haiku-5-5'], codex: [], 'grok-build': [] }, api: ['claude-fable-5-2', 'claude-opus-5-6', 'claude-haiku-5-5'] } };
      models = { active: 'standard', scales: { standard: { label: 'Estándar', usage: { 'claude-code': { judge: 'claude-fable-5-2', build: 'claude-opus-5-6', mechanical: 'claude-haiku-5-5' }, codex: { judge: null, build: null, mechanical: null }, 'grok-build': { judge: null, build: null, mechanical: null } }, api: { judge: 'claude-fable-5-2', build: 'claude-opus-5-6', mechanical: 'claude-haiku-5-5' } } } };
    } else {
      [s, models] = await Promise.all([call('GET', '/app/api/settings'), call('GET', '/app/api/settings/models')]);
    }
    project = { name: s.project.name ?? '', logo: s.project.logo ?? '', favicon: s.project.favicon ?? '' };
    shown = models.active;
  }
  load().catch(fail);

  async function saveProject(e) {
    e.preventDefault();
    try {
      const out = desk.proto ? { ...project } : await call('PUT', '/app/api/settings/project', { name: project.name || null, logo: project.logo || null, favicon: project.favicon || null });
      s.project = out;
      desk.me.project = out.name || '';
      refreshMe().catch(() => {});
      flash('project');
    } catch (err) { fail(err); }
  }
  async function pickTheme(id) {
    try {
      if (!desk.proto) await call('PUT', '/app/api/settings/theme', { preset: id });
      s.theme.preset = id;
      s.theme.hue = null;
      reloadTheme();
      refreshMe().catch(() => {});
      flash('theme');
    } catch (err) { fail(err); }
  }
  // The primary colour from a hue slider (src/theme.js HUE_MIN..HUE_MAX, OKLCH): the hue previews while
  // it moves and is saved when it is let go. Picking a preset clears it.
  const HUE_MIN = 50, HUE_MAX = 330;
  let hue = $state(null);
  $effect(() => { if (s && hue === null) hue = s.theme.hue ?? 160; });
  const hueTrack = `linear-gradient(to right, ${Array.from({ length: 12 }, (_, i) => `oklch(0.6 0.15 ${HUE_MIN + ((HUE_MAX - HUE_MIN) * i) / 11})`).join(', ')})`;
  async function pickHue() {
    try {
      if (!desk.proto) await call('PUT', '/app/api/settings/theme', { preset: s.theme.preset, hue });
      s.theme.hue = hue;
      reloadTheme();
      refreshMe().catch(() => {});
      flash('theme');
    } catch (err) { fail(err); }
  }
  // Light, dark or the device's setting: kept on this device (static/app-mode.js applies it before paint).
  const MODE_KEY = 'desk-theme';
  const readMode = () => { try { return localStorage.getItem(MODE_KEY) || 'system'; } catch { return 'system'; } };
  let mode = $state(readMode());
  function pickMode(m) {
    mode = m;
    try { if (m === 'system') localStorage.removeItem(MODE_KEY); else localStorage.setItem(MODE_KEY, m); } catch { /* private mode: this page only */ document.documentElement.dataset.theme = m === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : m; }
    window.dispatchEvent(new Event('desk-mode'));
  }
  const modeNames = { system: 'Sistema', light: 'Claro', dark: 'Oscuro' };

  async function revoke(a) {
    try {
      s.agents = desk.proto ? s.agents.filter((x) => x.id !== a.id) : (await call('POST', `/app/api/agents/${encodeURIComponent(a.id)}/revoke`, {})).agents;
      flash('agents');
    } catch (err) { fail(err); }
  }

  // Model scales
  const scale = $derived(models?.scales[shown]);
  const columns = $derived(s ? [...Object.keys(s.model_choices.usage).map((c) => ({ key: c, name: clientNames[c] ?? c, ids: s.model_choices.usage[c], cells: () => scale.usage[c] })), { key: 'api', name: 'Tokens de API', ids: s.model_choices.api, cells: () => scale.api }] : []);
  async function saveModels(nextActive = models.active) {
    try {
      const body = { active: nextActive, scales: models.scales };
      models = desk.proto ? { ...body } : await call('PUT', '/app/api/settings/models', body);
      flash('models');
    } catch (err) { fail(err); }
  }
  let newName = $state('');
  function addScale(e) {
    e.preventDefault();
    const label = newName.trim();
    if (!label) return;
    let id = label.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32) || 'escala';
    while (models.scales[id]) id = `${id.slice(0, 29)}-${Math.floor(Math.random() * 90 + 10)}`;
    const empty = { judge: null, build: null, mechanical: null };
    models.scales[id] = { label, usage: Object.fromEntries(Object.keys(s.model_choices.usage).map((c) => [c, { ...empty }])), api: { ...empty } };
    shown = id;
    newName = '';
  }
  function removeScale() {
    if (shown === models.active) return;
    delete models.scales[shown];
    shown = models.active;
    saveModels();
  }
</script>

{#snippet status(what)}
  {#if saved === what}<span class="saved" role="status">Guardado</span>{/if}
{/snippet}

<div class="settings">
  {#if onAll()}<p class="alert alert-soft" role="note">Estás en {desk.me.project}. Estos ajustes son los de la mesa {homeName}; para cambiar los de otra mesa, ábrela desde el selector.</p>{/if}
  {#if error}<p class="alert alert-error alert-soft" role="alert">No se guardó: {error}</p>{/if}
  {#if !s}
    <p class="empty" role="status">{error ? '' : 'Cargando…'}</p>
  {:else if sub === 'escalas'}
    <div class="set-head">
    <a class="btn btn-ghost btn-sm" href="#/ajustes">← Ajustes</a>
    <h2 class="page-title">Escalas de modelo</h2>
    <p class="lede">Qué modelo usa cada agente para cada tipo de trabajo. La escala activa es la que leen los agentes.</p>
    </div>
    <section class="set-sec">
    <div class="scale-tabs" role="group" aria-label="Escalas">
      {#each Object.entries(models.scales) as [id, sc]}
        <button class="btn btn-sm" class:btn-primary={shown === id} aria-pressed={shown === id} onclick={() => (shown = id)}>{sc.label}{id === models.active ? ' · activa' : ''}</button>
      {/each}
    </div>
    {#if scale}
      <div class="card card-border bg-base-100 px-4 py-2 my-3">
        <label class="field"><span>Nombre de la escala</span><input class="input input-bordered" maxlength="40" bind:value={scale.label} disabled={!s.editable} /></label>
        {#if shown === models.active}
          <p class="meta">Esta es la escala activa.</p>
        {:else if s.editable}
          <div class="row-actions">
            <button class="btn btn-outline btn-primary" onclick={() => saveModels(shown)}>Usar esta escala</button>
            <button class="btn btn-ghost" onclick={removeScale}>Borrar esta escala</button>
          </div>
        {/if}
      </div>
    {/if}
    </section>
    {#if scale}
      {#each columns as col}
        <section class="set-sec"><h3 class="set-title">{col.name}</h3>
        <div class="card card-border bg-base-100 set-card">
          {#each Object.keys(roleNames) as r}
            <label class="model-row">
              <span><strong>{roleNames[r]}</strong><small>{roleHints[r]}</small></span>
              {#if s.editable && col.ids.length}
                <select class="select select-bordered" aria-label="{col.name}: {roleNames[r]}" onchange={(e) => (col.cells()[r] = e.currentTarget.value || null)}>
                  <option value="" selected={!col.cells()[r]}>Sin asignar</option>
                  {#each col.ids as id}<option value={id} selected={col.cells()[r] === id}>{id}</option>{/each}
                </select>
              {:else}
                <span class="model-id">{col.cells()[r] ?? (col.ids.length ? 'Sin asignar' : 'Sin modelos para este agente')}</span>
              {/if}
            </label>
          {/each}
        </div></section>
      {/each}
      {#if s.editable}
        <div class="save-row"><button class="btn btn-primary" onclick={() => saveModels()}>Guardar escalas</button>{@render status('models')}</div>
        <section class="set-sec"><h3 class="set-title">Nueva escala</h3>
        <form class="card card-border bg-base-100 set-card inline-form" onsubmit={addScale}>
          <input class="input input-bordered" maxlength="40" placeholder="Nombre, por ejemplo Ahorro" aria-label="Nombre de la nueva escala" bind:value={newName} />
          <button class="btn" type="submit">Agregar</button>
        </form></section>
      {/if}
    {/if}
  {:else}
    <section class="set-sec">
      <div class="set-head">
        <h2 class="set-title">Proyecto</h2>
        <p class="lede">El nombre que ves arriba del menú, un logo opcional y el ícono de la pestaña.</p>
      </div>
      <form class="card card-border bg-base-100 set-card" onsubmit={saveProject}>
        <label class="field"><span>Nombre</span><input class="input input-bordered" maxlength="60" placeholder="Mesa de revisión" bind:value={project.name} disabled={!s.editable} /></label>
        <label class="field"><span>Logo (dirección https de una imagen)</span><input class="input input-bordered" type="url" placeholder="https://…" bind:value={project.logo} disabled={!s.editable} /></label>
        {#if s.project.logo}<img class="logo-preview" src={s.project.logo} alt="Logo actual" />{/if}
        <label class="field"><span>Ícono de la pestaña (dirección https)</span><input class="input input-bordered" type="url" placeholder="https://…" bind:value={project.favicon} disabled={!s.editable} /></label>
        {#if s.editable}<div class="save-row"><button class="btn btn-primary" type="submit">Guardar proyecto</button>{@render status('project')}</div>{/if}
      </form>
    </section>

    <section class="set-sec">
      <div class="set-head">
        <h2 class="set-title">Apariencia</h2>
        <p class="lede">El color de la mesa, para todos. El modo claro u oscuro es de este dispositivo.</p>
      </div>
      <div class="card card-border bg-base-100 set-card">
        <div class="field">
          <span id="mode-label">Modo</span>
          <div class="join" role="group" aria-labelledby="mode-label">
            {#each Object.entries(modeNames) as [m, name]}
              <button type="button" class="btn join-item" class:btn-primary={mode === m} aria-pressed={mode === m} onclick={() => pickMode(m)}>{name}</button>
            {/each}
          </div>
        </div>
        <label class="field">
          <span>Color propio</span>
          <span class="hue-row">
            <span class="theme-dot" style:--dot="oklch(0.5 0.15 {hue ?? 160})" aria-hidden="true"></span>
            <input class="range hue-range" type="range" min={HUE_MIN} max={HUE_MAX} step="1" bind:value={hue} style:--hue-track={hueTrack} disabled={!s.editable} onchange={pickHue} aria-valuetext="Tono {hue}" />
          </span>
          <small class="meta">{s.theme.hue != null ? 'En uso. Elige un tema abajo para volver a sus colores.' : 'Muévelo para usar tu propio color en vez del tema.'}</small>
        </label>
      </div>
      <div class="card card-border bg-base-100 set-card theme-grid" role="group" aria-label="Tema">
        {#each s.theme.presets as id}
          <button class="theme-opt" aria-pressed={s.theme.preset === id && s.theme.hue == null} disabled={!s.editable} onclick={() => pickTheme(id)}>
            <span class="theme-dot" style:--dot={s.theme.colors[id]}></span>{themeNames[id] ?? id}
          </button>
        {/each}
        {@render status('theme')}
      </div>
    </section>

    <section class="set-sec">
      <div class="set-head">
        <h2 class="set-title">Etiquetas</h2>
        <p class="lede">Una etiqueta nombra el área del producto de la que trata la tarjeta. Los agentes las ponen al crear una tarjeta; tú las cambias desde la tarjeta.</p>
      </div>
      <div class="card card-border bg-base-100 set-card">
        <h3 class="set-title">Reglas</h3>
        <ul class="tag-rules">
          <li>Nombra el área del producto o del proyecto (API, Console, Operator). No es el agente, el modelo, una persona, el tipo de tarjeta, un estado, una fecha ni un número de issue.</li>
          <li>De una a tres palabras, hasta {MAX_TAG} caracteres.</li>
          <li>Antes de crear una nueva se usa una que ya exista. Las etiquetas son libres: las sugeridas son un punto de partida, no un límite.</li>
        </ul>
        <h3 class="set-title">Sugeridas</h3>
        <p class="meta">Se ofrecen primero al etiquetar una tarjeta, y los agentes las leen antes de etiquetar.</p>
        <div class="tags">
          {#each suggested as t}
            <span class="badge badge-sm tag" data-color={colorOf(t)}>{t}<button type="button" aria-label="Quitar {t} de las sugeridas" title="Quitar" onclick={() => saveSuggested(suggested.filter((x) => x !== t))}>×</button></span>
          {:else}
            <span class="meta">Todavía no hay etiquetas sugeridas.</span>
          {/each}
        </div>
        {#if suggested.length < MAX_SUGGESTIONS}
          <form class="save-row" onsubmit={addSuggested}>
            <input class="input input-bordered" maxlength={MAX_TAG} placeholder="API, Console, Operator…" aria-label="Nueva etiqueta sugerida" bind:value={newTag} />
            <button class="btn" type="submit">Agregar</button>
            {@render status('tags')}
          </form>
        {/if}
      </div>
      <div class="set-head">
        <h3 class="set-title">Colores</h3>
        <p class="lede">El color de cada etiqueta, en los filtros y en cada tarjeta.</p>
      </div>
      <div class="card card-border bg-base-100 set-card">
        {#each allTags() as t}
          <fieldset class="tag-color">
            <legend><span class="badge badge-sm tag" data-color={colorOf(t)}>{t}</span></legend>
            {#each TAG_COLORS as col}
              <label class="swatch" data-color={col} title={colorNames[col]}><input type="radio" name="color-{t}" value={col} checked={colorOf(t) === col} onchange={() => setColor(t, col)} /><span class="sr-only">{colorNames[col]}</span></label>
            {/each}
          </fieldset>
        {:else}
          <p class="meta">Todavía ninguna tarjeta tiene etiquetas.</p>
        {/each}
      </div>
    </section>

    <section class="set-sec">
      <div class="set-head">
        <h2 class="set-title">Agentes</h2>
        <p class="lede">Los agentes que conectaste a la mesa. Desconectar uno le quita el acceso al instante.</p>
      </div>
      <div class="card card-border bg-base-100 set-card">
        <ul class="agent-list">
          {#each s.agents as a (a.id)}
            <li>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v3M8 7h8a3 3 0 0 1 3 3v6a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3v-6a3 3 0 0 1 3-3zM9 12h.01M15 12h.01M9 16h6" /></svg>
              <span class="agent-text"><strong>{a.name}</strong><small>Conectado {ago(a.since)} · {a.last_used_at ? `último uso ${ago(a.last_used_at)}` : 'sin usar todavía'}</small></span>
              <button class="btn btn-ghost btn-square" aria-label="Desconectar {a.name}" title="Desconectar {a.name}" onclick={() => revoke(a)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg></button>
            </li>
          {:else}
            <li class="meta">Todavía no conectas ningún agente.</li>
          {/each}
        </ul>
        <a class="btn btn-outline" href={s.connect_url}>Conectar otro agente</a>
        {@render status('agents')}
      </div>
    </section>

    <section class="set-sec">
      <div class="set-head">
        <h2 class="set-title">Escalas de modelo</h2>
        <p class="lede">Activa: <strong>{models.scales[models.active]?.label}</strong>. Qué modelo usa cada agente para juzgar, construir y tareas repetitivas.</p>
      </div>
      <div class="card card-border bg-base-100 set-card"><a class="btn btn-outline" href="#/ajustes/escalas">Ver y cambiar las escalas</a></div>
    </section>

    {#if desk.me.vault_url}
      <section class="set-sec">
        <div class="set-head">
          <h2 class="set-title">Llaves</h2>
          <p class="lede">Las llaves viven en el baúl del proyecto, fuera de la mesa. La mesa nunca ve sus valores.</p>
        </div>
        <div class="card card-border bg-base-100 set-card"><a class="btn btn-outline" href={desk.me.vault_url} target="_blank" rel="noopener noreferrer">Abrir el baúl de llaves</a></div>
      </section>
    {/if}

    <section class="set-sec">
      <div class="set-head">
        <h2 class="set-title">Cuenta</h2>
      </div>
      <div class="card card-border bg-base-100 set-card">
        <form method="post" action="/logout"><input type="hidden" name="csrf" value={desk.me.logout_csrf} /><button class="btn btn-ghost" type="submit">Cerrar sesión</button></form>
      </div>
    </section>
  {/if}
</div>
