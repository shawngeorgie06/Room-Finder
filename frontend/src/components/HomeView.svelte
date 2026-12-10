<script>
  import { app, setView, openBuilding } from '../lib/app.svelte.js';
  import { buildingPoint, distanceTo, formatDistance, locationQuality, requestLocation, usablePosition, isPositionStale } from '../lib/geo.js';
  import { buildingBand } from '../lib/status.js';
  import { announce } from '../lib/announce.js';
  import Icon from './Icon.svelte';
  import WhenBar from './WhenBar.svelte';
  import CampusMap from './CampusMap.svelte';

  let credit = $state();
  let geoNote = $state('');
  let mapNote = $state('');

  const totals = $derived(app.buildings.reduce((t, b) => ({ free: t.free + b.empty_rooms, all: t.all + b.total_rooms }), { free: 0, all: 0 }));
  const usable = $derived(usablePosition(app.position, app.now));
  const distance = b => (usable ? distanceTo(app.position, buildingPoint(b.building_metadata)) : null);
  const list = $derived.by(() => {
    const visible = app.hideFull ? app.buildings.filter(b => b.empty_rooms > 0) : [...app.buildings];
    if (app.buildingSort === 'distance' && usable) {
      return visible.sort((a, b) => {
        const da = distance(a), db = distance(b);
        if (da === null && db === null) return b.empty_rooms - a.empty_rooms;
        if (da === null) return 1;
        if (db === null) return -1;
        return da - db;
      });
    }
    return visible.sort((a, b) => b.empty_rooms - a.empty_rooms);
  });

  async function sortBy(mode) {
    if (mode === 'distance') {
      if (!app.position || isPositionStale(app.position, Date.now())) {
        geoNote = 'Finding your location…';
        try { app.position = await requestLocation(); }
        catch (error) {
          geoNote = error?.code === 1 ? "Location permission was denied, so buildings stay sorted by most free." : "Couldn't get your location, so buildings stay sorted by most free.";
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
    announce(app.hideFull ? `Showing ${app.buildings.filter(b => b.empty_rooms > 0).length} buildings with free rooms.` : `Showing all ${app.buildings.length} buildings.`);
  }
</script>

<h1 class="sr-only">Buildings with free rooms</h1>
<WhenBar />

<div class="hero">
  <button type="button" class="preview" aria-label="Open the campus map" onclick={() => setView('map')}>
    {#if credit}<CampusMap buildings={app.buildings} interactive={false} attribution={credit} onstatus={s => (mapNote = s.state === 'ready' || s.state === 'loading' ? '' : 'Map preview unavailable')} />{/if}
    <span class="hero-caption">
      <strong class="num">{app.shown ? `${totals.free} of ${totals.all}` : '–'}</strong> rooms free
    </span>
  </button>
  <div class="credit faint" bind:this={credit}></div>
  {#if mapNote}<span class="sr-only">{mapNote}</span>{/if}
</div>

<button type="button" class="finder group" onclick={() => (app.finderOpen = true)} data-focus-key="finder">
  <Icon name="search" />
  <span class="main"><span class="title">Find a free room</span><span class="sub">Best matches for this time, by how long they stay free</span></span>
  <span class="chev"><Icon name="chevron" /></span>
</button>

<div class="head">
  <h2 class="group-title">Buildings</h2>
  <div class="controls">
    <div class="segmented" role="group" aria-label="Sort buildings">
      <button type="button" aria-pressed={app.buildingSort === 'free'} onclick={() => sortBy('free')}>Most free</button>
      <button type="button" aria-pressed={app.buildingSort === 'distance'} onclick={() => sortBy('distance')}>Nearest</button>
    </div>
    <label class="check small"><input type="checkbox" checked={app.hideFull} onchange={toggleFull} data-focus-key="hide-full" />Hide full</label>
  </div>
</div>
{#if geoNote}<p class="geo muted">{geoNote}</p>{/if}

<div class="group" id="buildings-list">
  {#if !app.shown}
    <p class="empty muted">{app.data.phase === 'loading' ? 'Loading buildings…' : 'Buildings will appear once the schedule loads.'}</p>
  {:else if !list.length}
    <p class="empty muted">No building has a free room at this time.</p>
  {:else}
    <ul class="list">
      {#each list as b (b.building)}
        {@const band = buildingBand(b)}
        {@const d = distance(b)}
        <li>
          <button type="button" class="row" data-focus-key="building:{b.building}" onclick={() => openBuilding(b.building)}
            aria-label="{b.building_metadata?.name || b.building}, {b.empty_rooms} of {b.total_rooms} rooms free{d !== null ? `, ${formatDistance(d)}` : ''}">
            <span class="main"><span class="title">{b.building}</span><span class="sub">{[b.building_metadata?.name, d !== null ? formatDistance(d) : ''].filter(Boolean).join(' · ')}</span></span>
            <span class="count"><span class="status {band.kind}">{b.empty_rooms} free</span><span class="of faint">of {b.total_rooms}</span></span>
            <span class="chev"><Icon name="chevron" size={18} /></span>
          </button>
        </li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .hero { position: relative; margin-bottom: 12px; }
  .preview {
    position: relative; display: block; width: 100%; height: 180px; padding: 0; overflow: hidden; isolation: isolate;
    border: 1px solid var(--line); border-radius: var(--radius); background: var(--surface-2);
  }
  .hero-caption {
    position: absolute; left: 10px; bottom: 10px; z-index: 500; padding: 6px 10px; border-radius: 8px;
    background: var(--surface); color: var(--text); font-size: 14px; box-shadow: 0 1px 3px rgb(0 0 0 / 0.2);
  }
  .credit { font-size: 11px; text-align: right; padding: 3px 4px 0; }
  .credit :global(a) { color: var(--text-2); }
  .finder { display: flex; align-items: center; gap: 12px; width: 100%; padding: 12px 14px; text-align: left; color: var(--accent-text); }
  .finder:hover { background: var(--surface-2); }
  .finder .title { display: block; font-weight: 600; color: var(--text); }
  .finder .sub { display: block; font-size: 13px; color: var(--text-2); }
  .finder .main { flex: 1; }
  .head { display: flex; align-items: flex-end; justify-content: space-between; gap: 8px; flex-wrap: wrap; margin: 8px 0; }
  .head .group-title { margin: 12px 4px 0; }
  .controls { display: flex; align-items: center; gap: 12px; }
  .check.small { font-size: 14px; min-height: 40px; }
  .check.small input { width: 18px; height: 18px; }
  .geo { font-size: 13px; margin: 0 4px 8px; }
  .count { display: grid; justify-items: end; flex: none; }
  .of { font-size: 12px; }
  .empty { padding: 24px 16px; margin: 0; text-align: center; }
  @media (min-width: 900px) { .preview { height: 260px; } }
</style>
