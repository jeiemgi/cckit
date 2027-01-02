<script>
  // Agentes: what each agent is building and how far each task has got. A sub-navigation on the left
  // (a dropdown on a phone) opens seven screens: Ahora, Agentes, Cola y backlog, Entregado, Etapas,
  // and each task's Resumen and Traza. States are A2A task states. A trace is summarised here and
  // opened in Langfuse; the desk does not copy it. Live today: Ahora's card lists
  // (/app/api/agents/now), Ambientes (/app/api/environments) and Etapas (the Board). Everything else
  // still reads lib/agents-sample.js and says so on screen with a «Datos de muestra» notice.
  import { desk } from './lib/store.svelte.js';
  import { STEPS, STATE, tasks, agents, since, queue, delivered, envs as sampleEnvs, now as sampleNow, moreSample } from './lib/agents-sample.js';
  import { ago } from './lib/text.js';

  // #/agentes/<screen>[/<task id>]
  const where = $derived.by(() => {
    void desk.route;
    const [, , screen = 'ahora', id = ''] = location.hash.split('/');
    return { screen, id: Number(id) || null };
  });
  const task = $derived(where.id ? tasks.find((t) => t.id === where.id) : null);

  const screens = [
    { id: 'ahora', label: 'Ahora', icon: 'M12 8v4l3 2M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z' },
    { id: 'agentes', label: 'Agentes', icon: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21a7 7 0 0 1 14 0M17 11a3 3 0 1 0 0-6M22 21a6 6 0 0 0-4-5.6' },
    { id: 'ambientes', label: 'Ambientes', icon: 'M4 5h16v4H4zM4 10h16v4H4zM4 15h16v4H4z' },
    { id: 'cola', label: 'Cola y backlog', icon: 'M4 6h16M4 12h16M4 18h10' },
    { id: 'entregado', label: 'Entregado', icon: 'M5 12l5 5 9-10' },
    { id: 'etapas', label: 'Etapas', icon: 'M4 4h5v16H4zM10 4h5v10h-5zM16 4h4v7h-4z' },
  ];
  const label = $derived(task ? `#${task.id} ${task.title}` : screens.find((s) => s.id === where.screen)?.label ?? 'Ahora');
  const active = tasks.filter((t) => ['working', 'input-required', 'failed'].includes(t.state));
  const k = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} M` : `${Math.round(n / 1000)} k`);
  const dur = (min) => (min >= 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min} min`);
  const ms = (v) => (v >= 60000 ? dur(Math.round(v / 60000)) : `${(v / 1000).toFixed(1)} s`);
  const pct = (v) => `${Math.round(v * 100)} %`;
  // The one status a task card shows: the last step that finished, or the one that failed.
  const last = (t) => t.state === 'failed'
    ? { ok: false, text: `${STEPS[t.step]} falló` }
    : t.state === 'input-required'
      ? { ok: null, text: 'Espera tu respuesta' }
      : { ok: true, text: t.step > 0 ? `${STEPS[t.step - 1]} completado` : 'Tomado' };
  // Ambientes: each environment branch read live from /app/api/environments (the prototype reads the
  // sample), a local filter per environment, «Ver más» for older PRs and the PR summary in a side panel.
  // A link is drawn only for a real address; the sample has none.
  const https = (u) => typeof u === 'string' && u.startsWith('https://');
  let envs = $state([]);
  let envError = $state('');
  let envLoading = $state({});
  async function envGet(query = '') {
    const res = await fetch(`/app/api/environments${query}`, { credentials: 'same-origin' });
    if (!res.ok) throw new Error(String(res.status));
    return res.json();
  }
  async function loadEnvs() {
    if (desk.proto) { envs = structuredClone(sampleEnvs); return; }
    try {
      const r = await envGet();
      envs = r.environments || [];
      envError = r.error || (r.configured ? '' : 'not_configured');
    } catch (e) { envError = e.message; }
  }
  loadEnvs();
  // Ahora: what the desk itself knows, read from /app/api/agents/now (the prototype reads the sample).
  let now = $state(null);
  let nowError = $state('');
  async function loadNow() {
    if (desk.proto) { now = structuredClone(sampleNow); return; }
    try {
      const res = await fetch('/app/api/agents/now', { credentials: 'same-origin' });
      if (!res.ok) throw new Error(String(res.status));
      now = await res.json();
    } catch (e) { nowError = e.message; }
  }
  loadNow();
  const asks = $derived(now ? now.waiting.length + now.unread.length : 0);
  const lacks = (c) => c.missing.map((m) => (m === 'trace_id' ? 'sin traza' : 'sin origen')).join(' y ');
  async function moreEnv(e) {
    if (!e.has_more || envLoading[e.branch]) return;
    envLoading[e.branch] = true;
    try {
      if (desk.proto) { e.prs = [...e.prs, ...moreSample(e)]; e.has_more = false; return; }
      const r = await envGet(`?branch=${encodeURIComponent(e.branch)}&page=${e.page + 1}`);
      const got = r.environment;
      if (got) { e.prs = [...e.prs, ...got.prs.filter((p) => !e.prs.some((q) => q.pr === p.pr))]; e.page = got.page; e.has_more = got.has_more; }
    } finally { envLoading[e.branch] = false; }
  }
  // A PR is waiting when the next branch does not have it yet: the server lists them in `waiting`.
  const isWaiting = (e, p) => (e.waiting ?? []).includes(p.pr);
  let find = $state({});
  let pick = $state(null);
  let panel;
  const openPr = (p, e) => { pick = { ...p, env: e }; panel.showModal(); };
  // Where a PR is: every branch up to the one it was opened from, then each next branch it has reached.
  const where_ = (p) => {
    const at = envs.findIndex((e) => e.branch === p.env.branch);
    const on = envs.slice(0, at + 1).map((e) => e.branch);
    for (let i = at; i < envs.length - 1 && !isWaiting(envs[i], p); i++) on.push(envs[i + 1].branch);
    return on;
  };
  const money = (v) => `$${v.toFixed(2)}`;
  const envSay = (err) => (err === 'no_access' ? 'GitHub no dejó leer las ramas con la llave de la mesa.' : err === 'not_configured' ? 'La mesa no tiene repositorio configurado.' : 'No se pudieron leer los ambientes.');
</script>

{#snippet sample(what)}
  <!-- Anything not read from the desk yet says so: it is never drawn as if it were live. -->
  <div role="note" class="alert alert-info alert-soft mb-4"><svg class="size-5 act" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 8h.01M11 12h1v5h1M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z" /></svg><span><strong>Datos de muestra.</strong> {what}</span></div>
{/snippet}

{#snippet cardRow(c, meta)}
  <li class="min-w-0">
    <div class="card card-border bg-base-100">
      <div class="card-body gap-1 p-4">
        <a class="link link-hover font-semibold leading-snug line-clamp-2" href="#/c/{encodeURIComponent(c.card_id)}">{c.title}</a>
        <p class="sec-meta grow-0 line-clamp-2">{[c.agent, c.from].filter(Boolean).join(' · ')}{c.agent || c.from ? ' · ' : ''}{meta}</p>
        {#if https(c.trace)}<a class="link text-sm" href={c.trace} target="_blank" rel="noopener noreferrer">Abrir traza en Langfuse</a>{/if}
      </div>
    </div>
  </li>
{/snippet}

{#snippet state(s)}
  <span class="badge badge-sm {STATE[s].badge} whitespace-nowrap">{STATE[s].label}</span>
{/snippet}

{#snippet steps(t)}
  <!-- One compact element everywhere: a line per delivery step, filled up to where the task is.
       Labels show under each segment from 40rem; on a phone only the current step is named. -->
  <div class="track" aria-label="Avance: {STEPS[t.step]}, paso {t.step + 1} de {STEPS.length}">
    <ol class="grid grid-cols-6 gap-1">
      {#each STEPS as s, i}
        <li class="grid gap-1 min-w-0">
          <span class="seg" class:seg-on={i < t.step || (i === t.step && t.state !== 'failed')} class:seg-bad={i === t.step && t.state === 'failed'}></span>
          <span class="seg-label max-sm:hidden" class:seg-now={i === t.step}>{s}</span>
        </li>
      {/each}
    </ol>
    <p class="seg-label seg-now sm:hidden">{STEPS[t.step]} · paso {t.step + 1} de {STEPS.length}</p>
  </div>
{/snippet}

{#snippet taskRow(t)}
  {@const s = last(t)}
  <li class="min-w-0">
    <a class="card card-border bg-base-100 hover:bg-base-200 transition-colors h-full ticket" href="#/agentes/tarea/{t.id}">
      <div class="card-body gap-2 p-4">
        <strong class="leading-snug line-clamp-2">#{t.id} {t.title}</strong>
        <p class="sec-meta grow-0 line-clamp-2">{t.agent} · {t.doing}</p>
        <p class="last mt-auto grow-0" class:last-ok={s.ok === true} class:last-bad={s.ok === false} class:last-ask={s.ok === null}>
          <svg class="size-4" viewBox="0 0 24 24" aria-hidden="true"><path d={s.ok === true ? 'M5 12l5 5 9-10' : s.ok === false ? 'M6 6l12 12M18 6L6 18' : 'M12 7v6M12 17h.01M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z'} /></svg>{s.text}
        </p>
      </div>
    </a>
  </li>
{/snippet}

{#snippet envCard(e, i)}
  {@const next = envs[i + 1]}
  {@const waiting = (p) => next && isWaiting(e, p)}
  {@const shown = e.prs.filter((p) => `${p.pr} ${p.title} ${p.author}`.toLowerCase().includes((find[e.branch] ?? '').toLowerCase()))}
  <section class="card card-border bg-base-100">
    <div class="card-body gap-2 p-4">
      <h2 class="sec-title mb-0 flex items-center gap-2">{#if https(e.url)}<a href={e.url} target="_blank" rel="noopener noreferrer" title="Abrir la rama en GitHub"><code class="branch">{e.branch}</code></a>{:else}<code class="branch">{e.branch}</code>{/if}<span class="sec-meta font-normal">{e.label}</span></h2>
      <p class="sec-meta grow-0">{e.sha} · {ago(e.at)}</p>
      {#if next}
        {@const n = (e.waiting ?? []).length}
        <p class="last grow-0" class:last-ask={n} class:last-ok={!n}><svg class="size-4" viewBox="0 0 24 24" aria-hidden="true"><path d={n ? 'M12 7v5l3 2M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z' : 'M5 12l5 5 9-10'} /></svg>{n ? `${n} ${n === 1 ? 'cambio aún no llega' : 'cambios aún no llegan'} a ${next.branch}` : `Todo llegó a ${next.branch}`}</p>
      {:else}
        <p class="last last-ok grow-0"><svg class="size-4" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12l5 5 9-10" /></svg>Publicado</p>
      {/if}
      <label class="input input-sm w-full mt-1"><svg class="size-4 opacity-60" viewBox="0 0 24 24" aria-hidden="true"><path d="M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4" /></svg><input type="search" placeholder="Buscar en {e.branch}" bind:value={find[e.branch]} /></label>
      <ul class="env-list scroll-area env-tall">
        {#each shown as p}
          <li class="env-row">
            <svg class="size-4 env-icon" class:text-success={!waiting(p)} class:warn={waiting(p)} viewBox="0 0 24 24" role="img" aria-label={waiting(p) ? `Aún no llega a ${next.branch}` : 'Llegó'}><path d={waiting(p) ? 'M12 7v5l3 2M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z' : 'M5 12l5 5 9-10'} /></svg>
            {#if https(p.url)}<a class="pr-link" href={p.url} target="_blank" rel="noopener noreferrer" title="Abrir PR {p.pr} en GitHub">PR {p.pr}</a>{:else}<span class="pr-link pr-plain">PR {p.pr}</span>{/if}
            <button type="button" class="env-open" onclick={() => openPr(p, e)}>{p.title}{#if p.author}<span class="sec-meta">&nbsp;· {p.author}</span>{/if}</button>
          </li>
        {:else}<li class="sec-meta">Nada coincide.</li>{/each}
        {#if e.has_more && !(find[e.branch] ?? '')}
          <li class="env-more"><button type="button" class="btn btn-sm btn-ghost w-full" disabled={envLoading[e.branch]} onclick={() => moreEnv(e)}>{envLoading[e.branch] ? 'Cargando…' : 'Ver más'}</button></li>
        {/if}
      </ul>
    </div>
  </section>
{/snippet}

<div class="agents">
  <!-- Desktop: the sub-navigation, as in Supabase. Phone: the same list in a dropdown. -->
  <aside class="subnav" aria-label="Agentes">
    <ul class="menu w-full">
      <li class="menu-title">Agentes</li>
      {#each screens as s}
        <li><a href="#/agentes/{s.id}" class:menu-active={!task && where.screen === s.id} aria-current={!task && where.screen === s.id ? 'page' : undefined}>
          <svg class="size-5" viewBox="0 0 24 24" aria-hidden="true"><path d={s.icon} /></svg>{s.label}
          {#if s.id === 'ahora' && asks}<span class="status status-warning" aria-label="Hay tarjetas que te necesitan"></span>{/if}
        </a></li>
      {/each}
      <li class="menu-title mt-4">En curso · muestra</li>
      {#each active as t}
        <li><a href="#/agentes/tarea/{t.id}" class:menu-active={task?.id === t.id} aria-current={task?.id === t.id ? 'page' : undefined}>
          <span class="status" class:status-info={t.state === 'working'} class:status-warning={t.state === 'input-required'} class:status-error={t.state === 'failed'} aria-label={STATE[t.state].label}></span>
          <span class="truncate">#{t.id} {t.title}</span>
        </a></li>
      {/each}
    </ul>
  </aside>

  <div class="subnav-phone dropdown w-full">
    <div tabindex="0" role="button" class="btn w-full justify-between">{label}<svg class="size-4" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg></div>
    <ul tabindex="-1" class="dropdown-content menu popover z-30 w-full">
      {#each screens as s}<li><a href="#/agentes/{s.id}" class:menu-active={!task && where.screen === s.id}>{s.label}</a></li>{/each}
      <li class="menu-title">En curso · muestra</li>
      {#each active as t}<li><a href="#/agentes/tarea/{t.id}" class:menu-active={task?.id === t.id}>#{t.id} {t.title}</a></li>{/each}
    </ul>
  </div>

  <main class="pane">
    {#if task}
      <header class="pane-head">
        <nav class="breadcrumbs text-sm" aria-label="Ruta"><ul><li><a href="#/agentes/agentes">Agentes</a></li><li><a href="#/agentes/agentes">{task.agent}</a></li><li>#{task.id}</li></ul></nav>
      </header>
      <div class="pane-body">
      {@render sample('Esta tarea es un ejemplo: la mesa aún no lee las tareas de los agentes.')}
      <header class="mb-4">
        <button type="button" class="btn btn-ghost btn-sm -ml-3 mb-1" onclick={() => history.back()}><svg class="size-5" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>Regresar</button>
        <h1 class="text-2xl font-semibold">#{task.id} {task.title}</h1>
        <p class="muted mt-1 flex flex-wrap items-center gap-x-2">{@render state(task.state)} {task.agent} · {task.model}{task.pr ? ` · PR ${task.pr}` : ''}{task.ci ? ` · CI ${task.ci}` : ''} · {ago(task.since)}</p>
      </header>
      <div role="tablist" class="tabs tabs-border mb-4">
        <a role="tab" class="tab" class:tab-active={where.screen === 'tarea'} href="#/agentes/tarea/{task.id}">Resumen</a>
        <a role="tab" class="tab" class:tab-active={where.screen === 'traza'} href="#/agentes/traza/{task.id}">Traza</a>
      </div>
      {#if where.screen === 'traza'}
        <section class="card card-border bg-base-100">
          <div class="card-body">
            <h2 class="sec-title">Qué hizo, paso a paso</h2>
            <p class="muted text-sm">Leído de su traza. El detalle completo vive en Langfuse.</p>
            {#if task.trace.tree.length}
              <ol class="grid gap-2">
                {#each task.trace.tree[0].children as c}
                  <li class="flex items-baseline justify-between gap-4 border-b pb-2 rule"><span class:text-error={c.bad}>{c.say}</span><span class="muted text-sm whitespace-nowrap">{c.n} {c.n === 1 ? 'vez' : 'veces'} · {ms(c.ms)}</span></li>
                {/each}
              </ol>
            {:else}<p class="muted">Todavía no hay pasos.</p>{/if}
            {#if https(task.trace.url)}<div class="card-actions justify-end"><a class="btn" href={task.trace.url} target="_blank" rel="noopener noreferrer">Abrir en Langfuse</a></div>{:else}<p class="sec-meta">Dato de ejemplo: esta traza no existe en Langfuse.</p>{/if}
          </div>
        </section>
      {:else}
        <div class="grid gap-4 lg:grid-cols-3 items-stretch">
          <section class="card card-border bg-base-100 lg:col-span-2">
            <div class="card-body">
              <p class="grow-0">{task.doing}</p>
              {@render steps(task)}
              <h3 class="sec-title sec-next">Qué ha pasado</h3>
              <ol class="events scroll-area">
                {#each task.timeline as e}
                  <li><span class="dot" class:dot-bad={e.bad}></span><span>{e.what}</span><span class="sec-meta ml-auto whitespace-nowrap">{ago(e.at)}</span></li>
                {/each}
              </ol>
              {#if task.question}
                <div class="ask rounded-box p-4 mt-4 grid gap-2" role="group" aria-label="Te pregunta">
                  <span class="sec-meta">Te pregunta</span>
                  <p class="font-medium m-0 ask-q">{task.question}</p>
                  <div class="flex flex-wrap gap-2"><button class="btn btn-sm">Bloquear</button><button class="btn btn-sm">Solo avisar</button></div>
                </div>
              {/if}
            </div>
          </section>
          <section class="card card-border bg-base-100">
            <div class="card-body">
              <h2 class="sec-title">Cuánto lleva</h2>
              <p class="grow-0">{dur(task.minutes)} · {k(task.tokens)} tokens · {money(task.cost)}</p>
              <h2 class="sec-title sec-next">Qué puedes hacer</h2>
              <div class="grid gap-2">
                <button class="btn justify-start"><svg class="size-5 act" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v11H8l-4 4z" /></svg>Darle una indicación</button>
                <button class="btn justify-start"><svg class="size-5 act" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5v14M15 5v14" /></svg>Pausar</button>
                <button class="btn justify-start"><svg class="size-5 act" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7h11l-3-3M17 17H6l3 3" /></svg>Cambiar de agente o modelo</button>
                <button class="btn justify-start"><svg class="size-5 act" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6" /></svg>Cambiar prioridad</button>
                <button class="btn btn-outline btn-error justify-start"><svg class="size-5 act" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>Cancelar</button>
              </div>
            </div>
          </section>
        </div>
      {/if}
      </div>
    {:else}
      <header class="pane-head px-4 lg:px-8"><h1 class="head-title">{label}</h1></header>
      <div class="pane-body">
    {#if where.screen === 'agentes'}
      {@render sample('La mesa aún no lee los agentes ni sus tareas.')}
      <p class="muted mb-4">Un bloque por agente: su estado, lo que construye y lo que tiene en cola.</p>
      <div class="grid gap-4">
        {#each agents as a}
          {@const mine = tasks.filter((t) => t.agent === a.name)}
          <section class="card card-border bg-base-100">
            <div class="card-body gap-3">
              <div class="flex items-center justify-between gap-3"><h2 class="card-title">{a.name}</h2>{@render state(a.state)}</div>
              <p class="text-sm muted">{mine.length ? `${mine.length} ${mine.length === 1 ? 'tarea' : 'tareas'}` : 'Sin tareas'} · {a.queue} en cola · {a.tokens} M tokens hoy · {money(a.cost)}</p>
              {#if mine.length}<ul class="grid gap-3 in-agent">{#each mine as t}{@render taskRow(t)}{/each}</ul>{/if}
            </div>
          </section>
        {/each}
      </div>
    {:else if where.screen === 'ambientes'}
      {#if desk.proto}{@render sample('El prototipo no lee GitHub: estas ramas y PRs son ejemplos.')}{/if}
      <p class="muted mb-4">Qué corre en cada ambiente y qué falta por llegar al siguiente.</p>
      {#if envError}<p role="alert" class="alert alert-warning mb-4">{envSay(envError)}</p>{/if}
      <div class="grid gap-3 lg:grid-cols-3">{#each envs as e, i}{@render envCard(e, i)}{/each}</div>
    {:else if where.screen === 'cola'}
      {@render sample('La mesa aún no lee la cola ni el backlog.')}
      <div class="flex flex-wrap items-start justify-between gap-3 mb-4">
        <div><p class="muted">Qué sigue para cada agente, y lo que está listo para asignar.</p></div>
        <button class="btn btn-primary">Hacer triage y planear corridas</button>
      </div>
      <section class="card card-border bg-base-100 mb-4">
        <div class="card-body">
          <h2 class="sec-title">Siguiente para cada agente</h2>
          <div class="overflow-x-auto"><table class="table">
            <thead><tr><th>Agente</th><th>Siguiente</th><th class="text-right">En cola</th></tr></thead>
            <tbody>{#each queue.next as q}<tr><td>{q.agent}</td><td>{#if q.id}#{q.id} {q.title}{:else}<span class="muted">Nada asignado</span>{/if}</td><td class="text-right">{q.count}</td></tr>{/each}</tbody>
          </table></div>
        </div>
      </section>
      <section class="card card-border bg-base-100 mb-4">
        <div class="card-body">
          <h2 class="sec-title">Listo para construir · {queue.ready.length}</h2>
          <div class="overflow-x-auto"><table class="table">
            <thead><tr><th>Prioridad</th><th>Issue</th><th>Agente</th></tr></thead>
            <tbody>{#each queue.ready as r}<tr>
              <td>{#if r.priority}<span class="badge badge-sm badge-outline">{r.priority}</span>{:else}<span class="muted">—</span>{/if}</td>
              <td>#{r.id} {r.title}</td>
              <td>{#if r.agent}{r.agent}{:else}<button class="btn btn-sm">Asignar</button>{/if}</td>
            </tr>{/each}</tbody>
          </table></div>
        </div>
      </section>
      <div role="alert" class="alert"><span><strong>{queue.unsorted} sin clasificar.</strong> Issues sin etapa: elige Listo, Decidir o cerrar.</span><button class="btn btn-sm">Clasificar</button></div>
    {:else if where.screen === 'entregado'}
      {@render sample('La mesa aún no lee lo entregado por cada agente.')}
      <p class="muted mb-4">Para saber cuánto confiar en cada agente. Últimos 7 días.</p>
      <section class="card card-border bg-base-100 mb-4">
        <div class="card-body"><div class="overflow-x-auto"><table class="table">
          <thead><tr><th>Agente</th><th class="text-right">Entregadas</th><th class="text-right">Bien a la primera</th><th class="text-right">Tiempo medio</th><th class="text-right">Costo</th></tr></thead>
          <tbody>{#each delivered.byAgent as d}<tr><td>{d.agent}</td><td class="text-right">{d.count}</td><td class="text-right">{pct(d.firstTime)}</td><td class="text-right">{d.hours} h</td><td class="text-right">{money(d.cost)}</td></tr>{/each}</tbody>
        </table></div></div>
      </section>
      <section class="card card-border bg-base-100">
        <div class="card-body">
          <h2 class="sec-title">Últimas entregas</h2>
          <ul class="list">{#each delivered.latest as l}<li class="list-row"><div><strong>PR {l.pr} {l.title}</strong><p class="text-sm muted">{l.agent} · llegó a {l.where} {ago(l.at)}</p></div><span class="text-sm"><span class="text-success">+{l.plus}</span> <span class="text-error">−{l.minus}</span></span></li>{/each}</ul>
        </div>
      </section>
    {:else if where.screen === 'etapas'}
      <div class="fit">{#await import('./Board.svelte')}<p class="empty" role="status">Cargando…</p>{:then m}<m.default />{:catch}<p class="empty" role="alert">No se pudo abrir el tablero.</p>{/await}</div>
    {:else}
      <p class="muted mb-4">Lo que necesita de ti en la mesa, lo que los agentes aún no leen y dónde está cada cambio.</p>
      {#if desk.proto}{@render sample('El prototipo no lee la mesa ni GitHub: todo en esta página es un ejemplo.')}{/if}
      {#if nowError}<p role="alert" class="alert alert-warning mb-4">No se pudo leer la mesa.</p>{/if}
      <!-- The three lists side by side, each card linking to itself and, with a trace, to Langfuse. -->
      <div class="grid gap-4 lg:grid-cols-3 items-start mb-6">
        {#each [['Te esperan', now?.waiting, (c) => `creada ${ago(c.created_at)}`, 'Nada te espera.'], ['Respuestas sin leer', now?.unread, (c) => `respondida ${ago(c.answered_at)}`, 'Los agentes leyeron todo.'], ['Sin traza u origen', now?.untraced, lacks, 'Todas tienen traza y origen.']] as [name, list, meta, none]}
          <section>
            <h2 class="sec-title">{name}{list ? ` · ${list.length}` : ''}</h2>
            <ul class="grid gap-3 list-none p-0 m-0">
              {#if !list}<li class="sec-meta" role="status">{nowError ? '—' : 'Cargando…'}</li>
              {:else}{#each list as c}{@render cardRow(c, meta(c))}{:else}<li class="sec-meta">{none}</li>{/each}{/if}
            </ul>
          </section>
        {/each}
      </div>
      {#if now && !now.langfuse && !desk.proto}<p class="sec-meta mb-6">Sin LANGFUSE_BASE_URL la mesa no enlaza las trazas.</p>{/if}
      <div class="flex items-baseline justify-between"><h2 class="sec-title">Dónde está cada cambio</h2><a class="link text-sm" href="#/agentes/ambientes">Ver ambientes</a></div>
      {#if envError}<p class="sec-meta mb-6">{envSay(envError)}</p>{/if}
      <div class="grid gap-3 md:grid-cols-3 mb-6">{#each envs as e, i}{@render envCard(e, i)}{/each}</div>
      <h2 class="sec-title">Desde tu última visita</h2>
      {@render sample(`Estos números son un ejemplo (hace ${since.hours} h): la mesa aún no los calcula.`)}
      <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {#each [['Llegaron a develop', since.develop, ''], ['A producción', since.production, ''], ['Con errores', since.failed, 'text-error'], ['Gastado', money(since.cost), '']] as [l, v, c]}
          <div class="card card-border bg-base-100"><div class="card-body p-4 gap-0"><span class="sec-meta">{l}</span><strong class="text-xl {c}">{v}</strong></div></div>
        {/each}
      </div>
    {/if}
      </div>
    {/if}
  </main>
  <!-- The PR summary slides in from the right: a native dialog in daisyUI's modal-end placement. -->
  <dialog class="modal modal-end" bind:this={panel} aria-label="Resumen del PR">
    <div class="modal-box popover h-full max-h-none w-full max-w-md rounded-none">
      {#if pick}
        <form method="dialog"><button class="btn btn-ghost btn-sm btn-square absolute right-3 top-3" aria-label="Cerrar"><svg class="size-5" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg></button></form>
        <p class="sec-meta">PR {pick.pr}{#if pick.author} · {pick.author}{/if}</p>
        <h2 class="text-lg font-semibold mt-1 mb-4">{pick.title}</h2>
        <h3 class="sec-title">Dónde está</h3>
        <ul class="grid gap-2 mb-4 list-none p-0">
          {#each envs as e}
            {@const on = where_(pick).includes(e.branch)}
            <li class="flex items-center gap-2"><svg class="size-4" class:text-success={on} class:warn={!on} viewBox="0 0 24 24" aria-hidden="true"><path d={on ? 'M5 12l5 5 9-10' : 'M12 7v5l3 2M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z'} /></svg><code class="branch">{e.branch}</code><span class="sec-meta">{on ? 'llegó' : 'aún no'}</span></li>
          {/each}
        </ul>
        {#if https(pick.url)}<a class="btn btn-sm" href={pick.url} target="_blank" rel="noopener noreferrer">Abrir PR {pick.pr} en GitHub</a>{:else}<p class="sec-meta">Dato de ejemplo: sin dirección en GitHub.</p>{/if}
      {/if}
    </div>
    <form method="dialog" class="modal-backdrop"><button>Cerrar</button></form>
  </dialog>
</div>

<style>
  /* As in Pendientes: the sub-navigation sits on the shell's grey, the content on the lighter pane,
     and lines inside the pane use the pane's own line colour so they stay visible in both themes. */
  .agents { display: grid; min-height: 100%; background: var(--pane); }
  .subnav { display: none; }
  .subnav-phone { padding: .75rem 1rem 0; }
  .pane { min-width: 0; background: var(--pane); }
  .pane-head { position: sticky; top: 0; z-index: 10; display: flex; align-items: center; gap: .25rem; min-height: calc(var(--head-row) + var(--head-pad) * 2); padding: var(--head-pad) 1rem; background: var(--shell); border-bottom: 1px solid var(--line); }
  .pane-body { padding: 1rem; }
  .muted { color: var(--muted); }
  /* Text styles, shared by every screen: a section title and the small grey meta line. */
  .cards { display: grid; gap: .75rem; grid-template-columns: repeat(auto-fill, minmax(17rem, 1fr)); list-style: none; margin-top: 0; padding: 0; }
  .last { display: flex; align-items: center; gap: .375rem; font-size: .875rem; font-weight: 600; margin: 0; }
  .last svg { fill: none; stroke: currentColor; stroke-width: 2.5; }
  .last-ok { color: var(--color-success); }
  .last-bad { color: var(--color-error); }
  .last-ask { color: var(--warn-text); }
  /* Every task card is the same height in all three columns; text is clamped to two lines. */
  .ticket { min-height: 8.75rem; }
  /* Inside an agent's block the tasks are a plain stack: each is as tall as its text. */
  .in-agent :global(.ticket) { min-height: 0; }
  .env-tall { height: 20rem; }
  .branch { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: .875rem; padding: .125rem .375rem; border-radius: .375rem; background: var(--shell); border: 1px solid var(--pane-line); }
  /* Icon, PR number and title share the first line: every part is one 1.25rem line box, top-aligned. */
  .env-row { display: flex; gap: .375rem; align-items: flex-start; padding: .375rem .5rem; border-radius: .5rem; line-height: 1.25rem; }
  .env-icon { flex: none; margin-top: .125rem; fill: none; stroke: currentColor; stroke-width: 2; }
  .env-more { padding: .25rem; }
  .env-row:hover { background: var(--panel); }
  .pr-plain { text-decoration: none !important; }
  .pr-link { flex: none; line-height: 1.25rem; font-weight: 600; white-space: nowrap; text-decoration: underline; text-underline-offset: 2px; }
  .env-open { text-align: left; min-width: 0; font: inherit; line-height: 1.25rem; padding: 0; }
  /* The PR list is its own scroll area: a framed well with a fixed height. */
  .env-tall { border: 1px solid var(--pane-line); border-radius: .5rem; background: var(--pane); padding: .25rem; }
  .pr-link svg, .act { fill: none; stroke: currentColor; stroke-width: 2; align-self: center; }
  .ask-q { color: var(--text); }
  .env-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 0; align-content: start; font-size: .875rem; }
  /* A long history scrolls inside its card instead of stretching the page. */
  .scroll-area { max-height: 16rem; overflow-y: auto; overscroll-behavior: contain; }
  .sec-title { font-size: 1rem; font-weight: 600; margin: 0 0 .5rem; }
  /* A heading after other content in the same card keeps clear of it. */
  .sec-title.sec-next { margin-top: 1.5rem; }
  .sec-meta { font-size: .8125rem; color: var(--muted); }
  .seg { display: block; height: .375rem; border-radius: 999px; background: var(--pane-line); }
  .seg-on { background: var(--color-primary); }
  .seg-bad { background: var(--color-error); }
  .seg-label { font-size: .75rem; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin: 0; }
  .seg-now { color: var(--text); font-weight: 600; }
  .track { display: grid; gap: .375rem; }
  .events { display: grid; gap: 0; margin: 0; padding: 0; list-style: none; }
  .events li { position: relative; display: flex; align-items: baseline; gap: .75rem; padding: .5rem 0 .5rem 1.25rem; border-bottom: 1px solid var(--pane-line); }
  .events li:last-child { border-bottom: 0; }
  .dot { position: absolute; left: .125rem; top: 1rem; width: .5rem; height: .5rem; border-radius: 999px; background: var(--color-success); }
  .dot-bad { background: var(--color-error); }
  .fit :global(.board-page) { padding-bottom: 0; }
  .fit :global(.board-head), .fit :global(.stages) { padding-inline: 0; }
  .fit :global(.stages) { height: calc(100dvh - 12rem); }
  .head-title { font-size: var(--head-title); line-height: var(--head-row); font-weight: 600; margin: 0; }
  .warn { color: var(--warn-text); fill: none; stroke: currentColor; stroke-width: 2; }
  .rule { border-color: var(--pane-line); }
  /* A panel sits on --panel, between the pane's white and the shell's grey, so it reads as a surface; what
     sits inside a panel (a task, a well) goes back to the pane's white. */
  .pane :global(.card-border), .pane :global(.stats) { border: 1px solid var(--pane-line); background: var(--panel); }
  .pane :global(.card-border .card-border), .pane :global(a.card-border) { background: var(--pane); }
  .pane :global(a.card-border:hover) { background: var(--soft); }
  .pane :global(.stat) { border-color: var(--pane-line); }
  /* Steps not reached yet use base-300, which is too faint on the pane in the dark theme. */
  .pane :global(.steps), .pane :global(.progress) { --color-base-300: var(--pane-line); }
  .pane :global(.timeline hr) { background: var(--pane-line); }
  .pane :global(.timeline-box) { border-color: var(--pane-line); background: var(--pane); }
  .pane :global(.ask) { background: var(--shell); }
  .subnav :global(svg), .subnav-phone :global(svg) { fill: none; stroke: currentColor; stroke-width: 1.75; stroke-linecap: round; stroke-linejoin: round; }
  @media (min-width: 64rem) {
    .agents { grid-template-columns: 15rem minmax(0, 1fr); height: 100dvh; overflow: hidden; }
    .subnav { display: block; background: var(--shell); border-inline-end: 1px solid var(--line); padding: .75rem .5rem; overflow-y: auto; }
    .subnav-phone { display: none; }
    .pane { overflow-y: auto; }
    /* Every Agentes page centres its content in the pane, at the same width, so nothing jumps between pages. */
    .pane-body { padding: 1.5rem 2rem; max-width: 72rem; margin-inline: auto; }
  }
</style>
