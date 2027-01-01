<script>
  // The strip on top of an image's frame: what kind of capture it is (by its shape), what it shows and its
  // size in pixels.
  import { isPhone } from './lib/images.js';
  let { im } = $props();
  const kind = $derived(isPhone(im) ? 'phone' : im.width >= 700 ? 'desktop' : 'crop');
  const NAME = { phone: 'Teléfono', desktop: 'Computadora', crop: 'Recorte' };
  const ICON = {
    phone: 'M8 3h8a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM11 18h2',
    desktop: 'M3 5h18v11H3zM8 20h8M12 16v4',
    crop: 'M7 3v14h14M3 7h14v14',
  };
</script>

<span class="shot-bar">
  <svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d={ICON[kind]} /></svg>
  <span class="shot-what">{im.alt || 'Imagen'}</span>
  <span class="shot-dims">{NAME[kind]}{im.width && im.height ? ` · ${im.width} × ${im.height}` : ''}</span>
</span>
