<script>
  // A draft of the query: nothing is committed until Apply validates it.
  import { app, applyQuery } from '../lib/app.svelte.js';
  import { DAYS } from '../lib/shared.js';
  import { DEFAULT_SOON } from '../lib/status.js';
  import Sheet from './Sheet.svelte';
  import Icon from './Icon.svelte';

  const q = app.query;
  const initialFor = String(q.for || 0);
  let day = $state(q.day), at = $state(q.at), until = $state(q.until), minutes = $state(initialFor);
  let soon = $state(String(app.soon)), freeAllDay = $state(app.freeAllDay), error = $state('');
  const durations = [['0', 'Any length'], ['30', '30 min'], ['60', '1 hour'], ['90', '1.5 hours'], ['120', '2 hours'], ['180', '3 hours']];
  if (!durations.some(([v]) => v === initialFor)) durations.push([initialFor, `${initialFor} min`]);
  let fields = {};

  const close = () => { app.filtersOpen = false; };
  function apply() {
    const message = applyQuery({ ...app.query, day, at, until, for: Number(minutes) });
    error = message;
    if (message) {
      const target = message.includes('after') ? 'until' : message.includes('duration') ? 'for' : 'at';
      fields[target]?.focus();
      return;
    }
    app.soon = Number(soon) || DEFAULT_SOON;
    app.freeAllDay = freeAllDay;
    close();
  }
  function reset() {
    day = ''; at = ''; until = ''; minutes = '0'; soon = String(DEFAULT_SOON); freeAllDay = false; error = '';
  }
  // When opened to fix a problem, start at the field most likely at fault.
  const initial = q.until ? '#f-until' : q.for ? '#f-for' : '#f-day';
</script>

<Sheet label="Time and filters" onclose={close} id="filter-sheet" {initial}>
  <header class="head">
    <h2>Time and filters</h2>
    <button type="button" class="icon-btn" aria-label="Close filters" onclick={close}><Icon name="close" /></button>
  </header>
  <form class="body" onsubmit={event => { event.preventDefault(); apply(); }}>
    <div class="field"><label for="f-day" class="label">Day</label>
      <select id="f-day" class="input" bind:value={day} bind:this={fields.day}>
        <option value="">Today</option>
        {#each DAYS as d (d)}<option value={d}>{d}</option>{/each}
      </select>
    </div>
    <div class="pair">
      <label class="field"><span>From (Eastern)</span><input id="f-at" class="input" type="time" bind:value={at} bind:this={fields.at} /></label>
      <label class="field"><span>Until (Eastern)</span><input id="f-until" class="input" type="time" bind:value={until} bind:this={fields.until} /></label>
    </div>
    <p class="hint faint">Leave From empty to mean right now.</p>
    <div class="field"><label for="f-for" class="label">Free for at least</label>
      <select id="f-for" class="input" bind:value={minutes} bind:this={fields.for} disabled={!!until}>
        {#each durations as [value, text] (value)}<option {value}>{text}</option>{/each}
      </select>
    </div>
    {#if until}<p class="hint faint">An end time already sets how long it must stay free.</p>{/if}
    <div class="field"><label for="f-soon" class="label">Call it closing soon within</label>
      <select id="f-soon" class="input" bind:value={soon}>
        {#each ['15', '30', '45', '60'] as m (m)}<option value={m}>{m} minutes</option>{/each}
        {#if !['15', '30', '45', '60'].includes(soon)}<option value={soon}>{soon} minutes</option>{/if}
      </select>
    </div>
    <label class="check"><input type="checkbox" bind:checked={freeAllDay} />Only rooms free for the rest of the day</label>
    <p class="error-text" role="alert" id="filter-error">{error}</p>
    <button type="submit" hidden tabindex="-1">Apply</button>
  </form>
  <footer class="foot">
    <button type="button" class="btn" onclick={reset}>Reset</button>
    <span class="spacer"></span>
    <button type="button" class="btn" onclick={close}>Cancel</button>
    <button type="button" class="btn primary" onclick={apply}>Apply</button>
  </footer>
</Sheet>

<style>
  .head { display: flex; align-items: center; justify-content: space-between; padding: 8px 8px 4px 16px; }
  .head h2 { font-size: 18px; font-weight: 600; }
  .body { flex: 1; min-height: 0; overflow-y: auto; display: grid; gap: 14px; padding: 8px 16px 12px; align-content: start; }
  .pair { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
  .hint { margin: -8px 2px 0; font-size: 13px; }
  .foot { display: flex; gap: 8px; padding: 10px 16px 12px; border-top: 1px solid var(--line); }
  .spacer { flex: 1; }
</style>
