<script>
  // The short toolbar of a Markdown field: bold, italic, heading, list, task list, table, link, code, and
  // a switch that shows the text formatted. The person writes Markdown; a tool writes it for them around
  // the selection (lib/md-tools.js). The preview is drawn by the server's own renderer, so it shows what
  // the answer will look like. No button is ever disabled.
  import { tick } from 'svelte';
  import { TOOLS, applyTool } from './lib/md-tools.js';
  import { renderMarkdownWith } from '../../src/markdown-core.js';

  let { field, value = $bindable(''), preview = $bindable(false), label = 'Formato' } = $props();

  const LABELS = { copyCode: 'Copiar', copiedCode: 'Copiado', flowStart: 'Inicio', flowEnd: 'Fin', flowLabel: 'Flujo', flowStep: 'paso', flowSteps: 'pasos' };
  const html = $derived(preview ? renderMarkdownWith(value, LABELS) : '');
  const mac = typeof navigator !== 'undefined' && /Mac|iP(hone|ad|od)/.test(navigator.platform);
  const tip = (t) => (t.key ? `${t.label} (${mac ? '⌘' : 'Ctrl+'}${t.key.toUpperCase()})` : t.label);

  const ICONS = {
    list: 'M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01',
    tasks: 'M3 6l1.5 1.500L7 5M3 12l1.5 1.500L7 11M3 18l1.5 1.500L7 17M11 6h9M11 12h9M11 18h9',
    table: 'M4 5h16v14H4zM4 10h16M4 15h16M12 5v14',
    link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.700l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.700l1-1',
    code: 'M8 7l-5 5 5 5M16 7l5 5-5 5',
  };
  const GLYPHS = { bold: 'B', italic: 'I', heading: 'H' };

  /** Presses a tool: the text changes around the selection, which stays in the field. */
  export async function run(id) {
    if (!field) return;
    preview = false;
    const next = applyTool(id, value, field.selectionStart ?? value.length, field.selectionEnd ?? value.length);
    value = next.value;
    await tick();
    field.focus();
    field.setSelectionRange(next.start, next.end);
  }
  /** The tool of a Ctrl/Cmd shortcut pressed in the field; true when the key was one. */
  export function shortcut(e) {
    if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return false;
    const tool = TOOLS.find((t) => t.key === e.key.toLowerCase());
    if (!tool) return false;
    e.preventDefault();
    run(tool.id);
    return true;
  }
  async function toggle() {
    preview = !preview;
    if (!preview) { await tick(); field?.focus(); }
  }
</script>

<!-- mousedown is stopped so a press keeps the field's focus and its selection -->
<div class="md-tools" role="toolbar" aria-label={label}>
  {#each TOOLS as t}
    <button type="button" class="btn btn-sm btn-ghost btn-square" data-tool={t.id} aria-label={t.label} title={tip(t)} onmousedown={(e) => e.preventDefault()} onclick={() => run(t.id)}>{#if GLYPHS[t.id]}<span class="md-glyph md-glyph-{t.id}" aria-hidden="true">{GLYPHS[t.id]}</span>{:else}<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d={ICONS[t.id]} /></svg>{/if}</button>
  {/each}
  <button type="button" class="btn btn-sm btn-ghost btn-square md-eye" class:btn-active={preview} aria-label="Ver con formato" aria-pressed={preview} title={preview ? 'Volver a escribir' : 'Ver con formato'} onmousedown={(e) => e.preventDefault()} onclick={toggle}><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z" /></svg></button>
</div>
{#if preview}
  <div class="body md-preview" aria-label="Vista con formato" aria-live="polite">{#if value.trim()}{@html html}{:else}<p class="md-empty">Escribe algo para verlo con formato.</p>{/if}</div>
{/if}
