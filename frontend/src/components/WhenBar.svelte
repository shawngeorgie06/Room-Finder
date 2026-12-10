<script>
  import { app, contextParts, receipt, refreshNow, editFilters, setView } from '../lib/app.svelte.js';
  import { statusMessage, RETRYABLE, TERMINAL_PHASE } from '../lib/status-text.js';
  import { R } from '../lib/shared.js';
  import Icon from './Icon.svelte';

  const parts = $derived(contextParts());
  const phase = $derived(app.data.phase);
  const message = $derived(statusMessage(app.data, app.query, receipt()));
  const healthy = $derived(['success', 'refreshing'].includes(phase) && !!app.data.confirmed);
  const seconds = $derived(Math.max(0, Math.ceil((app.nextRefreshAt - app.now) / 1000)));
  const info = $derived(app.shown?.info);
  const today = $derived(R.campusTime(new Date(app.now + (app.data.offset ?? 0))).day);
  const noClasses = $derived(!!info && info.has_classes_today === false && app.shown?.context?.day === today);
  const stale = $derived(info?.status === 'stale');
  const between = $derived(info && (info.status === 'future' || (info.status === 'current' && info.in_session === false)));
</script>

<section class="when" id="data-status" data-state={phase} aria-label="Time and data status">
  <button type="button" class="moment" onclick={editFilters} data-focus-key="when">
    <span class="lead">{parts.lead}</span>
    <span class="time">{parts.day} {parts.time}{' '}<span class="tz">ET</span></span>
    {#if parts.window}<span class="window">{parts.window}</span>{/if}
    <span class="change">Change</span>
  </button>
  <div class="line" class:problem={!healthy && phase !== 'loading'}>
    <span id="data-status-text">{message}{#if healthy && phase === 'success'}<span class="faint">{' · '}next in {seconds}s</span>{/if}{#if phase === 'refreshing'}<span class="updating faint">{' · '}updating</span>{/if}</span>
    {#if RETRYABLE(phase)}<button type="button" class="btn small" onclick={refreshNow}><Icon name="refresh" size={16} />Retry</button>{/if}
    {#if TERMINAL_PHASE(phase)}<button type="button" class="btn small" onclick={editFilters}>Edit filters</button>{/if}
  </div>
</section>

{#if stale}
  <div class="notice warn"><Icon name="alert" /><p>This schedule is for {info.semester || 'an older semester'}, but {info.expected_semester || 'a new semester'} has started. Rooms may be wrong. <button type="button" class="inline" onclick={() => setView('settings')}>Update it</button></p></div>
{:else if between}
  <div class="notice info"><Icon name="info" /><p>{info.status === 'future' ? `${info.semester || 'This semester'} hasn't started yet.` : 'Classes are between sessions.'} Rooms follow the weekly class pattern, not the actual calendar.</p></div>
{/if}
{#if noClasses}
  <div class="notice"><Icon name="info" /><p>No classes are scheduled on {today}. Buildings may still be locked.</p></div>
{/if}

<style>
  .when { display: grid; gap: 4px; margin-bottom: 12px; }
  .moment {
    display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 8px; width: 100%; padding: 10px 14px;
    border: 1px solid var(--line); border-radius: var(--radius); background: var(--surface); text-align: left;
  }
  .moment:hover { border-color: var(--line-strong); }
  .lead { font-size: 13px; font-weight: 600; color: var(--text-2); }
  .time { font-size: 17px; font-weight: 600; font-variant-numeric: tabular-nums; }
  .tz { font-weight: 400; color: var(--text-3); font-size: 14px; }
  .window { font-size: 15px; color: var(--text); }
  .change { margin-left: auto; font-size: 14px; color: var(--accent-text); }
  .line { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 2px 4px; font-size: 13px; color: var(--text-2); }
  .line.problem { color: var(--text); font-size: 14px; padding: 8px 12px; border-radius: var(--radius-sm); background: var(--soon-soft); }
  .line.problem #data-status-text { flex: 1 1 220px; }
  .updating { animation: appear 0.2s 0.4s both; }
  @keyframes appear { from { opacity: 0; } }
  .notice { margin-bottom: 12px; }
  .inline { border: 0; background: none; padding: 0; color: var(--accent-text); text-decoration: underline; text-underline-offset: 2px; font-size: inherit; }
</style>
