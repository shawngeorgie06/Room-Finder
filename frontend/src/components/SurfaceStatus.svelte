<script>
  // The data status inside a sheet, shown only when something needs attention.
  import { app, receipt, refreshNow, editFilters } from '../lib/app.svelte.js';
  import { statusMessage, RETRYABLE, TERMINAL_PHASE } from '../lib/status-text.js';
  const phase = $derived(app.data.phase);
  const show = $derived(!['success', 'refreshing', 'loading'].includes(phase));
</script>

{#if show}
  <div class="surface-status" data-state={phase}>
    <p>{statusMessage(app.data, app.query, receipt())}</p>
    {#if RETRYABLE(phase)}<button type="button" class="btn small" onclick={refreshNow}>Retry</button>{/if}
    {#if TERMINAL_PHASE(phase)}<button type="button" class="btn small" onclick={editFilters}>Edit filters</button>{/if}
  </div>
{/if}

<style>
  .surface-status { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin: 0 16px 8px; padding: 8px 12px; border-radius: var(--radius-sm); background: var(--soon-soft); font-size: 14px; }
  .surface-status p { margin: 0; flex: 1 1 200px; }
</style>
