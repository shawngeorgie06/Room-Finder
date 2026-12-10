<script>
  import { app, openBuilding } from '../lib/app.svelte.js';
  import { buildingBand, freeCount } from '../lib/status.js';
  import CampusMap from './CampusMap.svelte';
  import Icon from './Icon.svelte';
  import WhenBar from './WhenBar.svelte';

  let map = $state();
  let status = $state({ state: 'loading', message: 'Loading map. You can use the building list while waiting.', fallback: true });
  const list = $derived([...app.buildings].sort((a, b) => freeCount(b) - freeCount(a)));
  const problem = $derived(!['ready', 'loading'].includes(status.state));
</script>

<h1 class="sr-only">Campus map</h1>
<!-- Counts are for a moment, like every other view: say which, and offer Retry. -->
<WhenBar />
<div class="layout">
  <div class="map-wrap">
    <CampusMap bind:this={map} buildings={app.buildings} onselect={b => openBuilding(b.building)} onstatus={s => (status = s)} />
    <ul class="legend" aria-label="Map key">
      <li><span class="status free">Half or more free</span></li>
      <li><span class="status soon">A few free</span></li>
      <li><span class="status busy">Full</span></li>
    </ul>
  </div>
  {#if problem}
    <div class="notice warn map-status" data-map-state={status.state}><p>{status.message}</p>
      {#if ['base-error', 'timeout', 'labels-error'].includes(status.state)}<button type="button" class="btn small" onclick={() => map?.retry()}>Retry map</button>{/if}
    </div>
  {/if}
  <section class="side" aria-label="Building list">
    <h2 class="group-title">Buildings</h2>
    <div class="group">
      {#if !list.length}<p class="muted empty">{app.shown ? 'No buildings.' : app.data.phase === 'loading' ? 'Loading buildings…' : 'Buildings will appear once the schedule loads.'}</p>{/if}
      <ul class="list">
        {#each list as b (b.building)}
          {@const band = buildingBand(b)}
          <li><button type="button" class="row" data-focus-key="map-building:{b.building}" onclick={() => openBuilding(b.building)}>
            <span class="main"><span class="title">{b.building}</span><span class="sub">{b.building_metadata?.name || ''}</span></span>
            <span class="status {band.kind}">{freeCount(b)} of {b.total_rooms} free</span>
            <span class="chev"><Icon name="chevron" size={18} /></span>
          </button></li>
        {/each}
      </ul>
    </div>
  </section>
</div>

<style>
  /* minmax(0, …): a long building name must not widen the page past the screen. */
  .layout { display: grid; gap: 12px; grid-template-columns: minmax(0, 1fr); }
  .map-wrap { position: relative; isolation: isolate; height: 58vh; min-height: 300px; border-radius: var(--radius); overflow: hidden; border: 1px solid var(--line); }
  .legend { position: absolute; z-index: 500; right: 10px; top: 10px; display: grid; gap: 2px; list-style: none; margin: 0; padding: 6px 10px; border-radius: 8px; background: var(--surface); box-shadow: 0 1px 3px rgb(0 0 0 / 0.2); }
  .legend .status { font-size: 12px; }
  .map-status { align-items: center; }
  .map-status p { flex: 1; }
  .side .group-title { margin-top: 4px; }
  .empty { padding: 16px; margin: 0; }
  @media (min-width: 1200px) {
    .layout { grid-template-columns: minmax(0, 1fr) 340px; align-items: start; }
    .map-wrap { height: calc(100vh - 56px); grid-row: span 2; }
    .side .group { max-height: calc(100vh - 120px); overflow-y: auto; }
  }
</style>
