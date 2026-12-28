<script>
  // Putting a card off until a day: it leaves Pendientes and comes back by itself that day. Not an answer.
  import { postpone, desk } from './lib/store.svelte.js';
  import { dayAfter, nextMonday, dayName } from './lib/text.js';
  let { card } = $props();
  let picked = $state('');
  let busy = $state(false);
  let error = $state('');
  const choices = $derived([
    { label: 'Mañana', until: dayAfter(1) },
    { label: 'En 3 días', until: dayAfter(3) },
    { label: 'El próximo lunes', until: nextMonday() },
  ]);
  // "jue 31 dic": short enough to sit beside its label on one line.
  const short = (day) => { const [y, m, d] = day.split('-').map(Number); return new Intl.DateTimeFormat('es', { weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(y, m - 1, d)); };
  async function put(until) {
    busy = true; error = '';
    try { await postpone(card, until); document.activeElement?.blur(); }
    catch (e) { error = `No se pudo guardar (${e.message}).`; }
    finally { busy = false; }
  }
</script>

{#if card.postponed}
  <div class="alert alert-info alert-soft postponed-note" role="status">
    <p><strong>Pospuesta hasta {dayName(card.postponed.until)}.</strong> No está en Pendientes; vuelve sola ese día. No cuenta como respuesta.</p>
    <button class="btn btn-sm" disabled={busy} onclick={() => put(null)}>Traer de vuelta</button>
  </div>
{:else if card.state === 'your_turn' || desk.proto}
  <div class="dropdown dropdown-end">
    <div tabindex="0" role="button" class="btn btn-ghost btn-sm" aria-label="Posponer esta tarjeta">
      <svg viewBox="0 0 24 24" aria-hidden="true" class="w-4 h-4"><path d="M12 8v4l3 2M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z" /></svg>
      Posponer
    </div>
    <ul tabindex="-1" class="dropdown-content menu popover z-30 w-72 max-w-[calc(100vw-1rem)]">
      <li class="menu-title">Volver a verla</li>
      {#each choices as c (c.label)}
        <li><button class="flex justify-between whitespace-nowrap" disabled={busy} onclick={() => put(c.until)}><span>{c.label}</span>{#if c.until !== dayAfter(1)}<span class="text-sm opacity-70">{short(c.until)}</span>{/if}</button></li>
      {/each}
      <li>
        <form class="flex gap-2 items-center px-3 py-2" onsubmit={(e) => { e.preventDefault(); if (picked) put(picked); }}>
          <label class="sr-only" for="later-{card.id}">Otra fecha</label>
          <input id="later-{card.id}" class="input input-sm" type="date" min={dayAfter(1)} max={dayAfter(366)} bind:value={picked} />
          <button class="btn btn-sm" type="submit" disabled={!picked || busy}>Listo</button>
        </form>
      </li>
      {#if error}<li class="text-error text-sm px-3 py-1" role="alert">{error}</li>{/if}
    </ul>
  </div>
{/if}
