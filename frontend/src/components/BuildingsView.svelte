<script>
  // Every building with its free count; a row opens that building's panel.
  import { app, openBuilding, currentSpanError } from '../lib/app.svelte.js';
  import { freeCount, buildingBand } from '../lib/status.js';
  import { buildingPoint, distanceTo, formatDistance, locationQuality, requestLocation, usablePosition, isPositionStale } from '../lib/geo.js';
  import { announce } from '../lib/announce.js';
  import Icon from './Icon.svelte';
  import WhenBar from './WhenBar.svelte';
  import Spans from './Spans.svelte';

  let geoNote = $state('');
  const spanError = $derived(currentSpanError());

  // ── The building list ──
  const totals = $derived(app.buildings.reduce((t, b) => ({ free: t.free + freeCount(b), all: t.all + b.total_rooms }), { free: 0, all: 0 }));
  const usable = $derived(usablePosition(app.position, app.now));
  const distance = b => (usable ? distanceTo(app.position, buildingPoint(b.building_metadata)) : null);
  const list = $derived.by(() => {
    const visible = app.hideFull ? app.buildings.filter(b => freeCount(b) > 0) : [...app.buildings];
    const byFree = (a, b) => freeCount(b) - freeCount(a) || a.building.localeCompare(b.building);
    if (app.buildingSort === 'distance' && usable) {
      return visible.sort((a, b) => {
        const da = distance(a), db = distance(b);
        if (da === null && db === null) return byFree(a, b);
        if (da === null) return 1;
        if (db === null) return -1;
        return da - db;
      });
    }
    return visible.sort(byFree);
  });

  async function sortBy(mode) {
    if (mode === 'distance') {
      if (!app.position || isPositionStale(app.position, Date.now())) {
        geoNote = 'Finding your location…';
        try { app.position = await requestLocation(); }
        catch (error) {
          geoNote = error?.code === 1 ? 'Location permission was denied, so buildings stay sorted by most free.' : "Couldn't get your location, so buildings stay sorted by most free.";
          app.buildingSort = 'free';
          return;
        }
      }
      const quality = locationQuality(app.position.accuracy);
      if (quality.tier === 'unusable') { geoNote = `${quality.message} Sorted by most free instead.`; app.buildingSort = 'free'; return; }
      geoNote = quality.message;
    } else geoNote = '';
    app.buildingSort = mode;
    announce(mode === 'distance' ? 'Buildings sorted by distance.' : 'Buildings sorted by most free rooms.');
  }
  function toggleFull() {
    app.hideFull = !app.hideFull;
    announce(app.hideFull ? `Showing ${app.buildings.filter(b => freeCount(b) > 0).length} buildings with free rooms.` : `Showing all ${app.buildings.length} buildings.`);
  }
</script>

<h1 class="sr-only">Buildings</h1>
<WhenBar />
<Spans wide />
{#if spanError}<p class="notice warn" role="alert">{spanError}</p>{/if}

<section class="buildings" aria-label="Building list">
  <header class="l-head">
    <h2 tabindex="-1">Buildings</h2>
    <span class="totals muted"><strong class="num">{app.shown ? totals.free : '–'}</strong> of {app.shown ? totals.all : '–'} rooms free</span>
  </header>
  <div class="controls">
    <div class="segmented" role="group" aria-label="Sort buildings">
      <button type="button" aria-pressed={app.buildingSort === 'free'} onclick={() => sortBy('free')}>Most free</button>
      <button type="button" aria-pressed={app.buildingSort === 'distance'} onclick={() => sortBy('distance')}>Nearest</button>
    </div>
    <label class="check"><input type="checkbox" checked={app.hideFull} onchange={toggleFull} data-focus-key="hide-full" />Hide full</label>
  </div>
  {#if geoNote}<p class="geo muted">{geoNote}</p>{/if}
  <button type="button" class="finder" onclick={() => (app.finderOpen = true)} data-focus-key="finder">
    <span class="finder-icon"><Icon name="search" size={18} /></span>
    <span class="f-main"><span class="f-title">Find a free room</span><span class="f-sub">Best matches for this time, by how long they stay free</span></span>
    <Icon name="chevron" size={18} />
  </button>
  <div id="buildings-list">
    {#if !app.shown}
      <p class="muted none">{app.data.phase === 'loading' ? 'Loading buildings…' : 'Buildings will appear once the schedule loads.'}</p>
    {:else if !list.length}
      <p class="muted none">No building has a free room at this time.</p>
    {:else}
      <ul class="b-list">
        {#each list as b (b.building)}
          {@const band = buildingBand(b)}
          {@const d = distance(b)}
          <li><button type="button" class="b-row" data-focus-key="building:{b.building}" onclick={() => openBuilding(b.building)}
            aria-label="{b.building_metadata?.name || b.building}, {freeCount(b)} of {b.total_rooms} rooms free{d !== null ? `, ${formatDistance(d)}` : ''}">
            <span class="code mono">{b.building}</span>
            <span class="name">{b.building_metadata?.name || b.building}{#if d !== null}<span class="faint">{' · '}{formatDistance(d)}</span>{/if}
              <span class="meter" aria-hidden="true"><span class={band.kind} style="width:{b.total_rooms ? (freeCount(b) / b.total_rooms) * 100 : 0}%"></span></span></span>
            <span class="count"><span class="mono n">{freeCount(b)}</span><span class="faint of">of {b.total_rooms}</span></span>
          </button></li>
        {/each}
      </ul>
    {/if}
  </div>
</section>

<style>
  .l-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; padding: 8px 2px; }
  .l-head h2 { font-size: 19px; font-weight: 800; letter-spacing: -0.02em; }
  .totals { font-size: 13px; white-space: nowrap; }
  .totals strong { color: var(--text); font-weight: 800; }
  .controls { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; padding: 0 2px 10px; border-bottom: 1px solid var(--line); }
  .check { min-height: 40px; font-size: 14px; }
  .check input { width: 18px; height: 18px; }
  .geo { margin: 8px 2px 0; font-size: 13px; }
  .finder {
    display: flex; align-items: center; gap: 12px; width: 100%; margin: 10px 0 4px; padding: 10px 12px;
    border: 1px solid var(--line); border-radius: 12px; background: var(--surface); text-align: left; color: var(--text-2);
  }
  .finder:hover { background: var(--surface-2); }
  .finder-icon { display: grid; place-items: center; flex: none; width: 34px; height: 34px; border-radius: 50%; background: var(--brand); color: var(--on-brand); }
  .f-main { flex: 1; min-width: 0; display: grid; }
  .f-title { font-weight: 700; color: var(--text); }
  .f-sub { font-size: 12px; }
  .b-list { list-style: none; margin: 0; padding: 0 0 8px; }
  .b-list li + li .b-row { border-top: 1px solid var(--line); }
  .b-row {
    display: flex; align-items: center; gap: 12px; width: 100%; min-height: 58px; padding: 10px 16px;
    border: 0; background: transparent; text-align: left;
  }
  .b-row:hover { background: var(--surface-2); }
  .code { flex: none; width: 3.6em; font-size: 14px; font-weight: 700; overflow-wrap: anywhere; }
  .name { flex: 1; min-width: 0; font-size: 14px; font-weight: 600; overflow-wrap: anywhere; }
  .meter { display: block; height: 4px; margin-top: 6px; border-radius: 2px; background: var(--surface-2); overflow: hidden; }
  .meter span { display: block; height: 100%; border-radius: 2px; background: var(--free-dot); }
  .meter .soon { background: var(--soon-dot); }
  .meter .busy { background: var(--busy-dot); }
  .count { flex: none; display: grid; justify-items: end; }
  .n { font-size: 16px; font-weight: 700; }
  .of { font-size: 12px; }

  .none { margin: 0; padding: 14px 2px; font-size: 14px; }
  @media (max-width: 899px) {
    /* Phones: text sized for reading at arm's length. */
    .l-head h2 { font-size: 21px; }
    .totals { font-size: 14px; }
    .b-row { min-height: 64px; gap: 14px; }
    .code { font-size: 15px; }
    .name { font-size: 16px; }
    .n { font-size: 18px; }
    .of { font-size: 13px; }
    .f-title { font-size: 16px; }
    .f-sub { font-size: 13px; }
    .check { font-size: 15px; }
  }
</style>
