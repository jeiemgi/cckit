<script>
  // Putting a card off until a day: it leaves Pendientes and comes back by itself that day. Not an answer.
  import { postpone, desk } from './lib/store.svelte.js';
  import { dayAfter, dayName } from './lib/text.js';
  let { card } = $props();
  let busy = $state(false);
  let error = $state('');
  const choices = $derived([
    { label: 'Mañana', until: dayAfter(1) },
    { label: 'Mañana +1', until: dayAfter(2) },
    { label: 'Mañana +2', until: dayAfter(3) },
  ]);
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
    <ul tabindex="-1" class="dropdown-content menu popover z-30 w-48">
      <li class="menu-title">Volver a verla</li>
      {#each choices as c (c.label)}
        <li><button class="whitespace-nowrap" disabled={busy} onclick={() => put(c.until)}>{c.label}</button></li>
      {/each}
      {#if error}<li class="text-error text-sm px-3 py-1" role="alert">{error}</li>{/if}
    </ul>
  </div>
{/if}
