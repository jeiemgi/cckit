<script>
  // The switch between the desktop and the phone size of one screen: one shows at a time. Icons, with the
  // words as each button's name and tooltip.
  let { phone = false, onpick } = $props();
</script>

<div class="join" role="group" aria-label="Tamaño">
  <button type="button" class="btn btn-sm btn-square join-item {phone ? 'btn-outline' : 'btn-neutral'}" aria-pressed={!phone} aria-label="Computadora" title="Computadora" onclick={() => onpick(false)}><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h18v11H3zM8 20h8M12 16v4" /></svg></button>
  <button type="button" class="btn btn-sm btn-square join-item {phone ? 'btn-neutral' : 'btn-outline'}" aria-pressed={phone} aria-label="Teléfono" title="Teléfono" onclick={() => onpick(true)}><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3h8a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM11 18h2" /></svg></button>
</div>
