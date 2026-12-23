<script>
  import { app, contextParts, receipt, refreshNow, editFilters, setView } from '../lib/app.svelte.js';
  import { statusMessage, RETRYABLE, TERMINAL_PHASE } from '../lib/status-text.js';
  import { R } from '../lib/shared.js';
  import Icon from './Icon.svelte';
  // compact: one light line for the map's floating bar. The status line hides
  // only once a live answer has settled; warnings and notices always show.
  let { compact = false } = $props();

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

<section class="when" class:compact id="data-status" data-state={phase} aria-label="Time and data status">
  <button type="button" class="moment" onclick={editFilters} data-focus-key="when">
    <span class="lead" class:live={parts.lead === 'Now'}>{parts.lead}</span>
    <span class="time"><span class="day">{parts.day}</span> <span class="clock num">{parts.time}</span>{' '}<span class="tz">ET</span></span>
    {#if parts.window}<span class="window">{parts.window}</span>{/if}
    <span class="change">Change <Icon name="chevron" size={16} /></span>
  </button>
  <div class="line" class:problem={!healthy && phase !== 'loading'} hidden={compact && healthy && phase === 'success'}>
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
  .when { display: grid; gap: 6px; margin-bottom: 14px; }
  /* A departure-board card: the one dark surface, in both themes. */
  .moment {
    position: relative; display: grid; grid-template-columns: 1fr auto; align-items: end; gap: 6px 12px;
    width: 100%; padding: 14px 16px 15px; border: 0; border-radius: var(--radius); text-align: left;
    background: var(--ink); color: var(--on-ink); overflow: hidden; box-shadow: inset 0 0 0 1px rgb(255 255 255 / 0.07);
    background-image: repeating-linear-gradient(0deg, rgb(255 255 255 / 0.025) 0 1px, transparent 1px 4px);
  }
  .moment:hover .change { opacity: 1; }
  .lead {
    grid-column: 1 / -1; justify-self: start; display: inline-flex; align-items: center; gap: 7px;
    padding: 3px 9px 2px; border-radius: 999px; background: rgb(255 255 255 / 0.1);
    font-size: 11px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: rgb(247 244 236 / 0.8);
  }
  .lead.live { background: var(--brand); color: var(--on-brand); }
  .lead.live::before {
    content: ''; width: 6px; height: 6px; border-radius: 50%; background: currentColor;
    animation: pulse 2s ease-in-out infinite;
  }
  @keyframes pulse { 50% { opacity: 0.25; } }
  .time { grid-column: 1; grid-row: 2; display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 10px; min-width: 0; }
  .day { font-size: 15px; font-weight: 600; color: rgb(247 244 236 / 0.72); order: 2; }
  .clock { font-size: 36px; font-weight: 800; line-height: 1; letter-spacing: -0.03em; order: 1; }
  .tz { font-size: 12px; font-weight: 700; letter-spacing: 0.06em; color: rgb(247 244 236 / 0.5); order: 3; }
  .window { grid-column: 1 / -1; grid-row: 3; font-size: 15px; color: rgb(247 244 236 / 0.85); }
  /* Phones: the length shares the first line, so choosing one never moves the results. */
  @media (max-width: 899px) {
    .when:not(.compact) .lead { grid-row: 1; }
    .when:not(.compact) .window { grid-row: 1; justify-self: end; max-width: calc(100% - 124px); font-size: 14px; line-height: 1.2; text-align: right; }
  }
  .change {
    grid-column: 2; grid-row: 2; display: inline-flex; align-items: center; gap: 2px;
    font-size: 14px; font-weight: 600; color: var(--on-ink); opacity: 0.75;
  }
  .line { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 0 4px; font-size: 13px; color: var(--text-2); }
  .line.problem { color: var(--text); font-size: 14px; padding: 8px 12px; border-radius: var(--radius-sm); background: var(--soon-soft); }
  .line.problem #data-status-text { flex: 1 1 220px; }
  .updating { animation: appear 0.2s 0.4s both; }
  @keyframes appear { from { opacity: 0; } }
  .notice { margin-bottom: 12px; }
  .inline { border: 0; background: none; padding: 0; color: var(--accent-text); text-decoration: underline; text-underline-offset: 2px; font-size: inherit; }
  @media (min-width: 900px) { .when:not(.compact) .clock { font-size: 40px; } }
  /* The map bar's version: plain text on the floating surface. */
  .compact { margin: 0; gap: 4px; }
  .compact .moment {
    display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 6px; padding: 6px 10px; border-radius: 10px;
    background: transparent; background-image: none; box-shadow: none; color: var(--text);
  }
  .compact .moment:hover { background: var(--surface-2); }
  .compact .lead { padding: 0; background: none; color: var(--text-2); font-size: 11px; }
  .compact .lead.live { background: none; color: var(--brand); }
  .compact .lead.live::before { background: var(--brand); }
  .compact .time { gap: 0 5px; }
  .compact .day, .compact .clock, .compact .tz { order: 0; color: var(--text); font-size: 14px; font-weight: 600; letter-spacing: 0; line-height: 1.3; }
  .compact .day::after { content: ','; }
  .compact .tz { color: var(--text-2); font-size: 12px; }
  .compact .window { font-size: 13px; color: var(--text-2); }
  .compact .change { display: none; }
  .compact .line { padding: 0 10px 4px; font-size: 12px; }
  .compact .line.problem { font-size: 13px; padding: 6px 10px; }
  @media (max-width: 899px) {
    .compact .day, .compact .clock { font-size: 16px; }
    .compact .tz { font-size: 13px; }
    .compact .lead { font-size: 12px; }
  }
  .compact ~ .notice { flex-basis: 100%; margin: 2px 0 0; padding: 8px 10px; font-size: 13px; }
</style>
