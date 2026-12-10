<script>
  import { app, applyQuery, setBuildingFilter, finderRooms, setView, contextParts } from '../lib/app.svelte.js';
  import { buildingPoint, distanceTo, formatDistance, locationQuality, requestLocation, usablePosition, isPositionStale, haversineMeters, CAMPUS_CENTER } from '../lib/geo.js';
  import Sheet from './Sheet.svelte';
  import Icon from './Icon.svelte';
  import RoomRow from './RoomRow.svelte';
  import SurfaceStatus from './SurfaceStatus.svelte';

  let from = $state(app.query.at), until = $state(app.query.until), gapError = $state(''), geoNote = $state('');
  // Keep the gap inputs in step with the committed query (e.g. after Clear).
  let committed = $state(`${app.query.at}|${app.query.until}`);
  $effect(() => {
    const now = `${app.query.at}|${app.query.until}`;
    if (now !== committed) { committed = now; from = app.query.at; until = app.query.until; }
  });

  const points = $derived(new Map(app.buildings.map(b => [b.building, buildingPoint(b.building_metadata)])));
  const usable = $derived(usablePosition(app.position, app.now));
  const distance = room => (usable ? distanceTo(app.position, points.get(room.building)) : null);
  const results = $derived.by(() => {
    const list = finderRooms();
    if (app.finderSort === 'distance' && usable) {
      list.sort((a, b) => {
        const da = distance(a), db = distance(b);
        if (da === null && db === null) return 0;
        if (da === null) return 1;
        if (db === null) return -1;
        return da - db;
      });
    }
    return list.slice(0, 12);
  });
  const parts = $derived(contextParts());
  const codes = $derived([...new Set((app.roster || []).map(r => r.building))].sort());

  async function sortBy(mode) {
    if (mode === 'distance') {
      if (!app.position || isPositionStale(app.position, Date.now())) {
        geoNote = 'Finding your location…';
        try { app.position = await requestLocation(); geoNote = ''; }
        catch (error) {
          geoNote = error?.code === 1 ? 'Location permission was denied, so rooms stay sorted by free time.' : "Couldn't get your location, so rooms stay sorted by free time.";
          app.finderSort = 'time';
          return;
        }
      }
      const quality = locationQuality(app.position.accuracy);
      if (quality.tier === 'unusable') { geoNote = `${quality.message} Sorted by free time instead.`; app.finderSort = 'time'; return; }
      const far = haversineMeters(app.position.lat, app.position.lon, ...CAMPUS_CENTER) > 3000;
      geoNote = far ? "You look far from campus, so distances are from NJIT's Newark campus." : quality.message;
    } else geoNote = '';
    app.finderSort = mode;
  }

  function findGap() {
    if (!until) { gapError = 'Choose an end time.'; return; }
    gapError = applyQuery({ ...app.query, at: from, until });
  }
  function clearGap() {
    gapError = applyQuery({ ...app.query, until: '' });
  }
  const close = () => { app.finderOpen = false; };
</script>

<Sheet label="Find a free room" onclose={close} id="finder-sheet" initial="[data-close]" wide>
  <header class="head">
    <h2>Find a free room</h2>
    <button type="button" class="icon-btn" aria-label="Close finder" data-close onclick={close}><Icon name="close" /></button>
  </header>
  <SurfaceStatus />
  <div class="controls">
    <div class="segmented" role="group" aria-label="Sort rooms">
      <button type="button" aria-pressed={app.finderSort === 'time'} onclick={() => sortBy('time')}>Most free time</button>
      <button type="button" aria-pressed={app.finderSort === 'distance'} onclick={() => sortBy('distance')}>Closest to me</button>
    </div>
    {#if geoNote}<p class="note muted">{geoNote}</p>{/if}
    <div class="chips" role="group" aria-label="Building">
      <button type="button" class="chip" aria-pressed={!app.query.building} onclick={() => setBuildingFilter('')}>All</button>
      {#each codes as code (code)}<button type="button" class="chip" aria-pressed={app.query.building === code} onclick={() => setBuildingFilter(code)}>{code}</button>{/each}
    </div>
    <form class="gap" onsubmit={event => { event.preventDefault(); findGap(); }}>
      <p class="label gap-title">Free for a gap between classes</p>
      <label class="field"><span>From</span><input class="input" type="time" aria-label="Free from (Eastern)" bind:value={from} /></label>
      <label class="field"><span>Until</span><input class="input" type="time" aria-label="Free until (Eastern)" bind:value={until} /></label>
      <div class="gap-actions">
        <button type="submit" class="btn">Find</button>
        {#if app.query.until}<button type="button" class="btn quiet" onclick={clearGap}>Clear</button>{/if}
      </div>
    </form>
    <p class="error-text" role="alert" id="gap-error">{gapError}</p>
  </div>
  <div class="results">
    {#if app.query.until && app.shown}<p class="match muted" id="gap-summary">{finderRooms().length} {finderRooms().length === 1 ? 'room is' : 'rooms are'} free {parts.day} {parts.time} {parts.window}</p>{/if}
    {#if !app.shown}
      <p class="muted empty">{app.data.phase === 'loading' ? 'Loading rooms…' : 'Rooms will appear once the schedule loads.'}</p>
    {:else if !results.length}
      <p class="muted empty">No rooms are free for this time.</p>
    {:else}
      <ul class="list group" id="finder-results">
        {#each results as room (`${room.building}|${room.room}`)}
          {@const d = distance(room)}
          <RoomRow {room} scope="finder" extra={d !== null ? formatDistance(d) : ''} />
        {/each}
      </ul>
    {/if}
  </div>
  <footer class="foot">
    <button type="button" class="btn quiet" onclick={() => { close(); setView('rooms'); }}>See all rooms<Icon name="chevron" size={16} /></button>
  </footer>
</Sheet>

<style>
  .head { display: flex; align-items: center; justify-content: space-between; padding: 8px 8px 4px 16px; }
  .head h2 { font-size: 18px; font-weight: 600; }
  .controls { display: grid; gap: 10px; padding: 4px 16px 4px; }
  .note { font-size: 13px; margin: 0; }
  .gap { display: grid; grid-template-columns: 1fr 1fr auto; gap: 8px 10px; align-items: end; margin-top: 4px; }
  .gap-title { grid-column: 1 / -1; margin: 0; }
  .gap .field > span { font-size: 13px; }
  .gap-actions { display: flex; gap: 4px; }
  @media (max-width: 420px) { .gap { grid-template-columns: 1fr 1fr; } .gap-actions { grid-column: 1 / -1; } .gap-actions .btn { flex: 1; } }
  .results { flex: 1; min-height: 0; overflow-y: auto; padding: 4px 16px 8px; }
  .match { font-size: 13px; margin: 0 2px 8px; }
  .empty { text-align: center; padding: 24px 0; }
  .foot { padding: 6px 12px 10px; border-top: 1px solid var(--line); display: flex; justify-content: flex-end; }
</style>
