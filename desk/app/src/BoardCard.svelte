<script>
  // One ticket on the Board: issue or PR icon and number, title, priority and risk when they need
  // attention, then its kind and other labels. A press opens it on GitHub (only a real address).
  // Colour is never alone: each coloured mark carries an icon and its words. Strong colour only for
  // p0/p1 and high risk; the kind gets a soft tint; everything else stays neutral.
  let { card } = $props();

  const I = {
    issue: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2z',
    closed: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8 12l3 3 5-6',
    pr: 'M6 3v12M6 21a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM6 7a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM18 21a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM18 17V9a3 3 0 0 0-3-3h-4M13 3l-2 3 2 3',
    alert: 'M12 3l9 16H3zM12 10v4M12 17h.01',
    flag: 'M5 21V4M5 4h11l-2 4 2 4H5',
    feat: 'M12 3l2.5 5.5L20 9l-4 4 1 6-5-3-5 3 1-6-4-4 5.5-.5z',
    fix: 'M14 7l3-3 3 3-3 3M17 4l-9 9M8 13l-4 4 3 3 4-4M8 13l3 3',
    chore: 'M4 7h16M4 12h16M4 17h10',
    task: 'M5 12l4 4 10-10',
    docs: 'M7 3h7l5 5v13H7zM14 3v5h5',
  };
  const PRIO = { p0: { cls: 'badge-error', text: 'Urgente' }, p1: { cls: 'badge-warning', text: 'Alta' }, p2: { cls: 'badge-ghost', text: 'Media' }, p3: { cls: 'badge-ghost', text: 'Baja' } };
  const KIND = { feat: 'Función', fix: 'Arreglo', chore: 'Mantenimiento', task: 'Tarea', docs: 'Docs', security: 'Seguridad', ci: 'CI', spike: 'Exploración', plan: 'Plan' };

  const labels = $derived(card.labels ?? []);
  const value = (prefix) => labels.find((l) => l.startsWith(prefix))?.slice(prefix.length) ?? '';
  const prio = $derived(PRIO[value('priority:')] ?? null);
  const risky = $derived(value('risk:') === 'high');
  const kind = $derived(value('kind:'));
  const rest = $derived(labels.filter((l) => !/^(priority|risk|kind):/.test(l)));
  const urgent = $derived(['p0', 'p1'].includes(value('priority:')) || risky);
  const state = $derived(card.kind === 'pr' ? 'pr' : card.closed_at ? 'closed' : 'issue');
  const stateText = $derived(card.kind === 'pr' ? 'Pull request' : card.closed_at ? 'Issue cerrado' : 'Issue abierto');
  const real = $derived(typeof card.url === 'string' && card.url.startsWith('https://'));
</script>

{#snippet body()}
  <span class="bcard-top">
    <span class="bcard-num"><svg class="bi" class:bi-pr={state === 'pr'} class:bi-done={state === 'closed'} class:bi-open={state === 'issue'} viewBox="0 0 24 24" role="img" aria-label={stateText}><path d={I[state]} /></svg>{card.kind === 'pr' ? `PR ${card.id}` : `#${card.id}`}</span>
    <span class="bcard-flags">
      {#if risky}<span class="badge badge-sm badge-error gap-1"><svg class="bi" viewBox="0 0 24 24" aria-hidden="true"><path d={I.alert} /></svg>Riesgo alto</span>{/if}
      {#if prio}<span class="badge badge-sm {prio.cls} gap-1" title="priority:{value('priority:')}"><svg class="bi" viewBox="0 0 24 24" aria-hidden="true"><path d={I.flag} /></svg>{prio.text}</span>{/if}
    </span>
  </span>
  <strong class="bcard-title">{card.title}</strong>
  {#if kind || rest.length}
    <span class="bcard-labels">
      {#if kind}<span class="badge badge-sm kind kind-{kind} gap-1" title="kind:{kind}"><svg class="bi" viewBox="0 0 24 24" aria-hidden="true"><path d={I[kind] ?? I.task} /></svg>{KIND[kind] ?? kind}</span>{/if}
      {#each rest as l}<span class="badge badge-sm badge-ghost">{l}</span>{/each}
    </span>
  {/if}
{/snippet}

{#if real}
  <a class="bcard" class:bcard-urgent={urgent} href={card.url} target="_blank" rel="noopener noreferrer">{@render body()}</a>
{:else}
  <div class="bcard" class:bcard-urgent={urgent}>{@render body()}</div>
{/if}

<style>
  .bcard { display: flex; flex-direction: column; gap: .375rem; padding: .75rem; color: inherit; text-decoration: none; background: var(--surface); border: 1px solid var(--line); border-left-width: 3px; border-radius: .5rem; }
  .bcard-urgent { border-left-color: var(--warn); }
  a.bcard:hover, a.bcard:focus-visible { border-color: var(--text); }
  .bcard-top { display: flex; align-items: center; justify-content: space-between; gap: .5rem; }
  .bcard-num { display: inline-flex; align-items: center; gap: .25rem; font-size: .75rem; color: var(--muted); }
  .bcard-flags { display: inline-flex; gap: .25rem; flex-wrap: wrap; justify-content: flex-end; }
  .bcard-title { font-size: .875rem; font-weight: 600; line-height: 1.3; overflow-wrap: anywhere; }
  .bcard-labels { display: flex; flex-wrap: wrap; gap: .25rem; }
  .bi { width: .875rem; height: .875rem; flex: none; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
  .bi-open { color: var(--ok); }
  .bi-pr { color: var(--focus); }
  .bi-done { color: color-mix(in oklab, var(--color-secondary) 80%, var(--text)); }
  /* The kind is a soft tint, never a strong colour. */
  .kind { --kc: var(--muted); background: color-mix(in oklab, var(--kc) 16%, var(--surface)); color: color-mix(in oklab, var(--kc) 70%, var(--text)); border-color: transparent; font-weight: 600; }
  .kind-feat { --kc: var(--color-info); }
  .kind-fix { --kc: var(--color-error); }
  .kind-security { --kc: var(--color-error); }
  .kind-chore, .kind-ci { --kc: var(--color-neutral); }
  .kind-task, .kind-plan, .kind-spike { --kc: var(--color-secondary); }
  .kind-docs { --kc: var(--color-accent); }
</style>
