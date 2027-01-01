<script>
  // The switch between the desktop and the phone size of one screen: one shows at a time.
  let { phone = false, onpick } = $props();
</script>

<div class="join" role="group" aria-label="Tamaño">
  <button type="button" class="btn btn-sm join-item {phone ? 'btn-outline' : 'btn-neutral'}" aria-pressed={!phone} onclick={() => onpick(false)}>Computadora</button>
  <button type="button" class="btn btn-sm join-item {phone ? 'btn-neutral' : 'btn-outline'}" aria-pressed={phone} onclick={() => onpick(true)}>Teléfono</button>
</div>
