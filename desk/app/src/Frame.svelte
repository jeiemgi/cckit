<script>
  // The frame around a screenshot or a prototype: a window, a phone, or a plain edge for a crop.
  // Its thickness is FRAMES in lib/images.js; the sizes in app.css count on it.
  let { kind = 'window', label = '', children } = $props();
</script>

<span class="frame {kind}">
  {#if kind === 'plain'}
    {@render children()}
  {:else}
    <span class="frame-screen">
      {#if kind === 'window'}<span class="frame-bar"><i></i><i></i><i></i>{#if label}<span>{label}</span>{/if}</span>
      {:else}<span class="phone-top" aria-hidden="true"><span>9:41</span><i></i><svg viewBox="0 0 46 11"><rect x="0" y="7" width="2.2" height="4" rx=".6" /><rect x="3.3" y="5" width="2.2" height="6" rx=".6" /><rect x="6.6" y="2.6" width="2.2" height="8.4" rx=".6" /><rect x="9.9" y="0" width="2.2" height="11" rx=".6" /><path d="M21 11l2-2.4a3 3 0 0 0-4 0zM16.9 6.1l1.2 1.4a4.6 4.6 0 0 1 5.8 0l1.2-1.4a6.5 6.5 0 0 0-8.2 0zM14.6 3.4l1.2 1.4a8.1 8.1 0 0 1 10.4 0l1.2-1.4a10 10 0 0 0-12.8 0z" /><path fill-rule="evenodd" d="M32.5 0h10A2.5 2.5 0 0 1 45 2.5v6a2.5 2.5 0 0 1-2.5 2.5h-10A2.5 2.5 0 0 1 30 8.500v-6A2.5 2.5 0 0 1 32.500 0m0 1A1.5 1.5 0 0 0 31 2.500v6a1.500 1.500 0 0 0 1.500 1.500h10a1.500 1.500 0 0 0 1.500-1.500v-6A1.500 1.500 0 0 0 42.500 1z" /><rect x="32" y="2" width="11" height="7" rx="1" /></svg></span>{/if}
      {@render children()}
      {#if kind === 'phone'}<span class="phone-home" aria-hidden="true"></span>{/if}
    </span>
  {/if}
</span>
