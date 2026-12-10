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
  .bar { position: relative; height: 22px; border-radius: 6px; background: var(--free-soft); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--free-dot) 25%, transparent); }
  .block {
    position: absolute; top: 3px; bottom: 3px; border-radius: 3px; background: var(--text-3); opacity: 0.55;
    background-image: repeating-linear-gradient(135deg, transparent 0 3px, rgb(255 255 255 / 0.22) 3px 5px);
  }
  .block.current { background-color: var(--busy-dot); opacity: 1; }
  .now { position: absolute; top: -4px; bottom: -4px; width: 3px; margin-left: -1.5px; border-radius: 2px; background: var(--brand); box-shadow: 0 0 0 2px var(--surface); }
  .ticks { position: relative; height: 18px; margin-top: 4px; font-family: var(--mono); font-size: 11px; color: var(--text-3); }
  .ticks span { position: absolute; transform: translateX(-50%); top: 2px; }
  .ticks span:first-child { transform: none; }
  .ticks span:last-child { transform: translateX(-100%); }
</style>
