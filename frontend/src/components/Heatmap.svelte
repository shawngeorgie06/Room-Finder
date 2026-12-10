<script>
  // How busy the building is through the week: rooms with a class each hour.
  // A payload without days and hours arrays draws nothing (like master).
  import { heatShape } from '../lib/store.js';
  let { data } = $props();
  const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const ok = $derived(heatShape(data));
  const rows = $derived(ok ? data.days.map((counts, i) => ({ day: DAYS[i], counts }))
    .filter((row, i) => !(i >= 5 && row.counts.every(n => n === 0))) : []);
  const level = n => (data.total_rooms ? Math.max(0, Math.min(1, n / data.total_rooms)) : 0);
  const hourLabel = h => `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`;
</script>

{#if !ok}
<p class="muted none">Weekly schedule unavailable.</p>
{:else}
<div class="heat" style="--cols:{data.hours.length}">
  <span></span>
  {#each data.hours as h (h)}<span class="hour">{[7, 12, 17, 21].includes(h) ? `${h % 12 || 12}${h < 12 ? 'a' : 'p'}` : ''}</span>{/each}
  {#each rows as row (row.day)}
    <span class="day">{row.day}</span>
    {#each row.counts as n, i (i)}
      <span class="heat-cell" style="--l:{level(n)}" title="{row.day} {hourLabel(data.hours[i])}: {n} of {data.total_rooms} rooms have a class"></span>
    {/each}
  {/each}
</div>
<p class="legend faint"><span class="swatch quiet"></span>Quiet <span class="swatch busy"></span>Busy · hover a cell for the count</p>
{/if}

<style>
  .heat { display: grid; grid-template-columns: 30px repeat(var(--cols), 1fr); gap: 2px; align-items: center; }
  .hour, .day { font-size: 11px; color: var(--text-3); }
  .heat-cell { height: 14px; border-radius: 2px; background: color-mix(in srgb, var(--busy-dot) calc(var(--l) * 85%), var(--surface-2)); }
  .legend { display: flex; align-items: center; gap: 6px; font-size: 12px; margin: 8px 0 0; }
  .swatch { width: 12px; height: 12px; border-radius: 2px; display: inline-block; }
  .swatch.quiet { background: var(--surface-2); }
  .swatch.busy { background: var(--busy-dot); margin-left: 6px; }
</style>
