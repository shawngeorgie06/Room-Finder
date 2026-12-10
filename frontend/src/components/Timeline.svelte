<script>
  // 7 AM–10 PM day bar: classes as blocks, the query time as a line.
  import { clockFull } from '../lib/time.js';
  let { classes = [], nowMin = null, label = 'Now' } = $props();
  const START = 7 * 60, SPAN = 15 * 60;
  const pct = m => Math.max(0, Math.min(100, ((m - START) / SPAN) * 100));
  const ticks = [7, 10, 13, 16, 19, 22];
</script>

<div class="timeline" role="img" aria-label="{classes.length} classes between 7 AM and 10 PM{Number.isFinite(nowMin) ? `; ${label.toLowerCase()} is ${clockFull(nowMin)}` : ''}">
  <div class="bar">
    {#each classes as c, i (i)}
      <span class="block" class:current={c.is_current} style="left:{pct(c.start_min)}%;width:{Math.max(0.6, pct(c.end_min) - pct(c.start_min))}%"></span>
    {/each}
    {#if Number.isFinite(nowMin)}<span class="now" style="left:{pct(nowMin)}%"></span>{/if}
  </div>
  <div class="ticks" aria-hidden="true">
    {#each ticks as h (h)}<span style="left:{pct(h * 60)}%">{h % 12 || 12}{h < 12 ? 'a' : 'p'}</span>{/each}
  </div>
</div>

<style>
  .timeline { padding: 0 2px; }
  .bar { position: relative; height: 14px; border-radius: 4px; background: var(--free-soft); overflow: hidden; }
  .block { position: absolute; top: 0; bottom: 0; background: var(--busy-dot); opacity: 0.45; }
  .block.current { opacity: 0.9; }
  .now { position: absolute; top: -2px; bottom: -2px; width: 2px; margin-left: -1px; background: var(--accent); }
  .ticks { position: relative; height: 16px; font-size: 11px; color: var(--text-3); }
  .ticks span { position: absolute; transform: translateX(-50%); top: 2px; }
  .ticks span:first-child { transform: none; }
  .ticks span:last-child { transform: translateX(-100%); }
</style>
