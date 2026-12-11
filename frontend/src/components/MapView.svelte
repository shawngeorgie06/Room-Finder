<script>
  // Map first: the campus fills the view; the time and quick filters float on
  // top, the chosen building's card on the left (bottom on phones), and every
  // building is in the strip along the bottom so nothing needs the map itself.
  import { app, openBuilding, openRoom, selectMapBuilding, clearMapBuilding, SPANS, currentSpan, setSpan, contextParts } from '../lib/app.svelte.js';
  import { freeCount, fitsQuery, byMostFree, roomStatus } from '../lib/status.js';
  import { panelFloor } from '../lib/search.js';
  import { heatShape } from '../lib/store.js';
  import { announce } from '../lib/announce.js';
  import CampusMap from './CampusMap.svelte';
  import Icon from './Icon.svelte';
  import WhenBar from './WhenBar.svelte';

  const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  let map = $state();
  let status = $state({ state: 'loading', message: 'Loading map. You can use the building list while waiting.', fallback: true });
  let spanError = $state('');
  const list = $derived([...app.buildings].sort((a, b) => freeCount(b) - freeCount(a) || a.building.localeCompare(b.building)));
  const problem = $derived(!['ready', 'loading'].includes(status.state));
  const span = $derived(currentSpan());

  const code = $derived(app.mapBuilding);
  const summary = $derived(app.buildings.find(b => b.building === code));
  const rooms = $derived((app.roster || []).filter(r => r.building === code));
  const open = $derived(rooms.filter(fitsQuery).sort(byMostFree));
  const floors = $derived([...new Set(rooms.map(panelFloor))].sort((a, b) => a - b).map(f => (f === 0 ? 'G' : String(f))));
  const floorWord = f => (f === 0 ? 'Ground' : `Floor ${f}`);

  // Today's hours from the weekly heatmap: how many rooms have a class each hour.
  const parts = $derived(contextParts());
  const heat = $derived(app.shown?.heatmap?.building === code && heatShape(app.shown.heatmap.data) ? app.shown.heatmap.data : null);
  const hours = $derived.by(() => {
    if (!heat) return [];
    const row = heat.days[DAYS.indexOf(parts.day)] || [];
    return heat.hours.map((h, i) => ({ h, n: row[i] ?? 0 })).filter(x => x.h >= 8 && x.h <= 21);
  });
  const nowHour = $derived(Number.parseInt(app.shown?.context?.at ?? '', 10));
  const hourWord = h => `${h % 12 || 12}${h < 12 ? 'a' : 'p'}`;

  function choose(b) {
    if (app.mapBuilding === b.building) return;
    selectMapBuilding(b.building);
    announce(`${b.building_metadata?.name || b.building}: ${freeCount(b)} rooms free.`);
  }
  function pick(id) {
    spanError = setSpan(id);
    if (!spanError) announce(`Showing rooms free ${SPANS.find(s => s.id === id).label === 'Now' ? 'now' : SPANS.find(s => s.id === id).label}.`);
  }
</script>

<h1 class="sr-only">Campus map</h1>
<div class="map-wrap">
  <CampusMap bind:this={map} buildings={app.buildings} selected={code} onselect={choose} onstatus={s => (status = s)} />

  <div class="float top">
    <div class="bar card">
      <span class="brand" aria-hidden="true">NJIT Room Finder</span>
      <span class="rule" aria-hidden="true"></span>
      <WhenBar compact />
      <span class="rule" aria-hidden="true"></span>
      <div class="spans" role="group" aria-label="Free for">
        {#each SPANS as s (s.id)}
          <button type="button" aria-pressed={span === s.id} onclick={() => pick(s.id)}>{s.label}</button>
        {/each}
      </div>
    </div>
    {#if spanError}<p class="card note" role="alert">{spanError}</p>{/if}
    {#if problem}
      <div class="card note map-status" data-map-state={status.state}><p>{status.message}</p>
        {#if ['base-error', 'timeout', 'labels-error'].includes(status.state)}<button type="button" class="btn small" onclick={() => map?.retry()}>Retry map</button>{/if}
      </div>
    {/if}
  </div>

  {#if code}
    <section class="card building" aria-label="{summary?.building_metadata?.name || code}">
      <header class="b-head">
        <div class="b-ident">
          <h2>{summary?.building_metadata?.name || code}</h2>
          <p class="muted">{code}{floors.length ? ` · Floors ${floors.join(', ')}` : ''}</p>
        </div>
        <span class="open mono">{open.length} open</span>
        <button type="button" class="icon-btn close" aria-label="Close {code}" onclick={clearMapBuilding}><Icon name="close" size={18} /></button>
      </header>

      <div class="hours">
        <p class="h-label"><span>Rooms in use by hour (8a–9p)</span>{#if Number.isFinite(nowHour)}<span class="mono">{parts.lead === 'Now' ? 'Now' : 'At'}: {hourWord(nowHour)}</span>{/if}</p>
        {#if hours.length}
          <div class="bars" role="img" aria-label="Rooms in use each hour on {parts.day}, 8 AM to 9 PM">
            {#each hours as x (x.h)}
              <span class="bar-h" class:now={x.h === nowHour} style="--l:{heat.total_rooms ? x.n / heat.total_rooms : 0}" title="{hourWord(x.h)}: {x.n} of {heat.total_rooms} rooms in use"></span>
            {/each}
          </div>
        {:else}
          <p class="faint h-wait">{app.data.busy ? 'Loading the day…' : 'Hourly use unavailable.'}</p>
        {/if}
      </div>

      {#if open.length}
        <ul class="b-rooms">
          {#each open.slice(0, 4) as r (r.room)}
            {@const s = roomStatus(r, app.soon)}
            <li><button type="button" class="b-room" onclick={() => openRoom(r.building, r.room)} aria-label="Room {r.room}, {s.text}. Open schedule.">
              <span class="mono num-room">{r.room}</span>
              <span class="meta">{floorWord(panelFloor(r))}{r.capacity ? ` · Cap ${r.capacity}` : ''}</span>
              <span class="until {s.kind}">{s.kind === 'free' && r.minutes_until_next === null ? 'Until close' : s.short}</span>
            </button></li>
          {/each}
        </ul>
      {:else}
        <p class="muted none">{app.roster ? 'No rooms here are free for this time.' : 'Loading rooms…'}</p>
      {/if}
      <div class="b-foot">
        <button type="button" class="btn primary cta" onclick={() => openBuilding(code)} data-focus-key="map-all:{code}">
          {open.length ? `All ${open.length} open ${open.length === 1 ? 'room' : 'rooms'} in ${code}` : `All rooms in ${code}`}
        </button>
      </div>
    </section>
  {/if}

  <section class="strip card" aria-label="Building list">
    {#if !list.length}<p class="muted empty">{app.shown ? 'No buildings.' : app.data.phase === 'loading' ? 'Loading buildings…' : 'Buildings will appear once the schedule loads.'}</p>{/if}
    <ul>
      {#each list as b (b.building)}
        <li><button type="button" class="pill mono" aria-pressed={code === b.building} data-focus-key="map-building:{b.building}"
          aria-label="{b.building}{b.building_metadata?.name ? `, ${b.building_metadata.name}` : ''}: {freeCount(b)} of {b.total_rooms} free" onclick={() => choose(b)}>{b.building} · {freeCount(b)}</button></li>
      {/each}
    </ul>
  </section>
</div>

<style>
  /* The map fills the content area; everything else floats on it. */
  .map-wrap {
    position: relative; isolation: isolate; overflow: hidden;
    height: calc(100dvh - var(--topbar-h) - var(--tabbar-h) - env(safe-area-inset-top) - env(safe-area-inset-bottom));
    min-height: 420px;
    --strip-h: 64px;
  }
  .map-wrap :global(.leaflet-bottom) { bottom: var(--strip-h); }
  .card { background: var(--surface); border: 1px solid var(--line); border-radius: 14px; box-shadow: var(--shadow); }
  /* Above Leaflet's controls (z-index 1000). */
  .float { position: absolute; z-index: 1001; display: grid; gap: 8px; justify-items: start; pointer-events: none; }
  .float > * { pointer-events: auto; }
  .top { top: 10px; left: 10px; right: 10px; }

  .bar { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 6px; max-width: 100%; padding: 5px 6px 5px 14px; }
  .brand { font-weight: 800; font-size: 15px; letter-spacing: -0.02em; white-space: nowrap; }
  .rule { width: 1px; height: 20px; background: var(--line); }
  .spans { display: flex; gap: 2px; }
  .spans button {
    min-height: 34px; padding: 0 11px; border: 0; border-radius: 9px; background: transparent;
    color: var(--text-2); font-size: 13px; font-weight: 600; white-space: nowrap;
  }
  .spans button:hover { background: var(--surface-2); color: var(--text); }
  .spans button[aria-pressed='true'] { background: var(--ink); color: var(--on-ink); }
  @media (prefers-color-scheme: dark) { .spans button[aria-pressed='true'] { background: var(--text); color: var(--bg); } }
  .note { display: flex; align-items: center; gap: 10px; margin: 0; padding: 8px 12px; font-size: 13px; }
  .map-status { background: var(--soon-soft); }
  .map-status p { margin: 0; flex: 1; }

  /* The chosen building. */
  .building {
    position: absolute; z-index: 1002; left: 8px; right: 8px; bottom: calc(var(--strip-h) + 4px);
    display: flex; flex-direction: column; max-height: 58%; overflow: hidden;
  }
  .b-head { display: flex; align-items: flex-start; gap: 8px; padding: 14px 6px 0 16px; }
  .b-ident { flex: 1; min-width: 0; }
  .b-ident h2 { font-size: 19px; font-weight: 800; letter-spacing: -0.02em; overflow-wrap: anywhere; }
  .b-ident p { margin: 2px 0 0; font-size: 13px; }
  .open { flex: none; padding-top: 3px; font-size: 13px; font-weight: 700; }
  .close { width: 36px; height: 36px; margin-top: -4px; }
  .hours { padding: 12px 16px 12px; border-bottom: 1px solid var(--line); }
  .h-label { display: flex; justify-content: space-between; gap: 8px; margin: 0 0 8px; font-size: 12px; color: var(--text-2); }
  .bars { display: flex; align-items: flex-end; gap: 4px; height: 30px; }
  .bar-h {
    flex: 1; height: calc(6px + var(--l) * 24px); border-radius: 2px;
    background: color-mix(in srgb, var(--text-2) calc(25% + var(--l) * 60%), var(--surface-2));
  }
  .bar-h.now { background: var(--accent-text); }
  .h-wait { margin: 0; font-size: 13px; min-height: 30px; }
  .b-rooms { list-style: none; margin: 0; padding: 0; overflow-y: auto; }
  .b-rooms li + li { border-top: 1px solid var(--line); }
  .b-room {
    display: flex; align-items: baseline; gap: 10px; width: 100%; min-height: 44px; padding: 10px 16px;
    border: 0; background: transparent; text-align: left;
  }
  .b-room:hover { background: var(--surface-2); }
  .num-room { font-size: 15px; font-weight: 700; min-width: 3.2em; }
  .meta { flex: 1; min-width: 0; font-size: 13px; color: var(--text-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .until { flex: none; font-size: 13px; color: var(--text-2); }
  .until.soon { color: var(--soon); }
  .none { margin: 0; padding: 14px 16px; font-size: 14px; }
  .b-foot { padding: 10px 12px 12px; border-top: 1px solid var(--line); }
  .cta { width: 100%; min-height: 42px; border-radius: 10px; background: var(--accent-text); border-color: var(--accent-text); color: #fff; font-size: 14px; }
  @media (prefers-color-scheme: dark) { .cta { color: #0d1626; } }

  /* Every building, also the keyboard and no-map route. */
  .strip { position: absolute; z-index: 1001; left: 8px; right: 8px; bottom: 8px; padding: 6px; }
  .strip ul { display: flex; gap: 2px; margin: 0; padding: 0; list-style: none; overflow-x: auto; scrollbar-width: none; }
  .strip ul::-webkit-scrollbar { display: none; }
  .pill {
    flex: none; min-height: 38px; padding: 0 12px; border: 0; border-radius: 9px; background: transparent;
    color: var(--text); font-size: 13px; font-weight: 700; white-space: nowrap;
  }
  .pill:hover { background: var(--surface-2); }
  .pill[aria-pressed='true'] { background: var(--ink); color: var(--on-ink); }
  @media (prefers-color-scheme: dark) { .pill[aria-pressed='true'] { background: var(--text); color: var(--bg); } }
  .empty { margin: 0; padding: 8px 10px; font-size: 13px; }

  @media (max-width: 899px) {
    .brand, .rule { display: none; }
    .bar { padding-left: 6px; }
    .b-rooms li:nth-child(n + 4) { display: none; } /* three on a phone; the button lists them all */
  }
  @media (min-width: 900px) {
    .map-wrap { height: 100dvh; --strip-h: 0px; }
    .map-wrap :global(.leaflet-bottom.leaflet-left) { bottom: 8px; left: 8px; }
    .top { top: 16px; left: 16px; right: auto; max-width: calc(100% - 32px); }
    .building { left: 16px; right: auto; top: 84px; bottom: auto; width: 340px; max-height: calc(100% - 160px); }
    .strip { left: auto; right: 16px; bottom: 16px; max-width: min(640px, calc(100% - 420px)); }
  }
</style>
