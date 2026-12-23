<script>
  // How long the room has to stay free, one tap from the time it applies to.
  // The map's bar and the room list share it; `wide` is the list's full-width form.
  import { SPANS, currentSpan, setSpan, contextParts } from '../lib/app.svelte.js';
  let { wide = false } = $props();
  const span = $derived(currentSpan());
  const parts = $derived(contextParts());
</script>

<div class="spans" class:wide role="group" aria-label="Free for">
  {#each SPANS as s (s.id)}
    <button type="button" aria-pressed={span === s.id} onclick={() => setSpan(s.id)}>{s.id === 'now' && parts.preview ? 'At start' : s.label}</button>
  {/each}
</div>

<style>
  .spans { display: flex; gap: 2px; }
  button {
    min-height: 34px; padding: 0 11px; border: 0; border-radius: 9px; background: transparent;
    color: var(--text-2); font-size: 13px; font-weight: 600; white-space: nowrap;
  }
  button:hover { background: var(--surface-2); color: var(--text); }
  .wide { padding: 3px; margin-bottom: 8px; border-radius: 11px; background: var(--surface-2); }
  .wide button { flex: 1; min-height: 44px; padding: 0 6px; border-radius: 8px; }
  .wide button:hover { background: var(--line); }
  button[aria-pressed='true'], .wide button[aria-pressed='true'] { background: var(--ink); color: var(--on-ink); }
  @media (prefers-color-scheme: dark) {
    button[aria-pressed='true'], .wide button[aria-pressed='true'] { background: var(--text); color: var(--bg); }
  }
  @media (max-width: 899px) { button { font-size: 14px; min-height: 36px; } }
  @media (min-width: 900px) { .wide { max-width: 420px; } .wide button { min-height: 38px; } }
</style>
