<script>
  import { app, closeBuilding, openRoom, buildingName, contextParts } from '../lib/app.svelte.js';
  import { roomStatus, freeCount, windowFit } from '../lib/status.js';
  import { panelFloor } from '../lib/search.js';
  import Sheet from './Sheet.svelte';
  import Icon from './Icon.svelte';
  import Heatmap from './Heatmap.svelte';
  import Badge from './Badge.svelte';
  import SurfaceStatus from './SurfaceStatus.svelte';

  const code = $derived(app.building);
  const summary = $derived(app.buildings.find(b => b.building === code));
  const rooms = $derived((app.roster || []).filter(r => r.building === code));
  let filter = $state('');
  const floors = $derived.by(() => {
    const numbers = [...new Set(rooms.map(panelFloor))].sort((a, b) => a - b);
    return numbers.map(floor => {
      const all = rooms.filter(r => panelFloor(r) === floor);
      // The same meaning of "free" as the header and the Rooms list (freeCount).
      return { floor, free: all.filter(r => app.fits(r)).length,
        rooms: all.filter(r => !filter.trim() || String(r.room).toLowerCase().includes(filter.trim().toLowerCase())) };
    }).filter(f => f.rooms.length);
  });
  const heat = $derived(app.shown?.heatmap?.building === code ? app.shown.heatmap : null);
  const name = $derived(buildingName(code));
  // With a window or duration, "free" means free for all of it; "in use" is
  // still about the start, so it says so.
  const windowed = $derived(!!(app.query.until || app.query.for));
  const start = $derived(contextParts().time);
  /** A tile's look: a room free now that the filters leave out is not shown as free. */
  const tileKind = (r, s) => (['free', 'soon'].includes(s.kind) && !app.fits(r) ? 'short' : s.kind);
  const misfit = r => windowFit(r) || 'Not free for the rest of the day';
</script>

<Sheet kind="side" label="Building {code}" onclose={closeBuilding} id="building-panel" initial="self">
  <header class="head">
    <div class="ident">
      <h2 class="code"><Badge code={code} size="lg" /><span class="name">{name || code}</span></h2>
    </div>
    <button type="button" class="icon-btn" aria-label="Close building" data-close onclick={closeBuilding}><Icon name="close" /></button>
  </header>
  <SurfaceStatus />
  <p class="stats">
    {#if summary}<span class="status free">{freeCount(summary)} free</span><span class="status busy">{summary.occupied_rooms} in use{windowed ? ` at ${start}` : ''}</span><span class="muted">{summary.total_rooms} {summary.total_rooms === 1 ? 'room' : 'rooms'}</span>
    {:else}<span class="muted">Room counts unavailable</span>{/if}
  </p>

  <div class="scroll">
    <label class="field search"><span class="sr-only">Find a room number in {code}</span>
      <input class="input" type="search" placeholder="Room number" bind:value={filter} autocomplete="off" />
    </label>
    {#if !rooms.length}
      <p class="muted none">{app.shown ? 'No rooms listed for this building.' : 'Loading rooms…'}</p>
    {:else if !floors.length}
      <p class="muted none">No room number matches “{filter}”.</p>
    {/if}
    {#each floors as f (f.floor)}
      <section class="floor" data-floor-head={f.floor}>
        <h3 class="floor-title"><span>{f.floor === 0 ? 'Ground floor' : `Floor ${f.floor}`}</span><span class="faint">{f.free} free</span></h3>
        <div class="tiles">
          {#each f.rooms as r (r.room)}
            {@const s = roomStatus(r, app.soon)}
            {@const fit = tileKind(r, s) === 'short' ? misfit(r) : ''}
            <button type="button" class="tile {tileKind(r, s)}" data-room={r.room} data-focus-key="floor:{JSON.stringify([r.building, r.room])}"
              aria-label="Room {r.room}, {s.text}{fit ? `. ${fit}` : ''}. Open schedule." title={fit ? `${s.text}. ${fit}` : s.text} onclick={() => openRoom(r.building, r.room)}>
              <span class="num tile-room">{r.room}</span>
              <span class="tile-status">{s.short}</span>
              {#if fit}<span class="tile-note" aria-hidden="true">{windowFit(r) ? 'Not whole window' : 'Not rest of day'}</span>{/if}
            </button>
          {/each}
        </div>
      </section>
    {/each}

    <section class="week">
      <h3 class="floor-title">When it's busy <span class="faint">7 AM–10 PM</span></h3>
      <div id="building-heatmap">
        {#if heat?.data}<Heatmap data={heat.data} />
        {:else if heat || !app.data.busy}<p class="muted none">Weekly schedule unavailable.</p>
        {:else}<p class="muted none">Loading the week…</p>{/if}
      </div>
    </section>
  </div>
</Sheet>

<style>
  .head { display: flex; align-items: flex-start; gap: 8px; padding: 10px 8px 2px 16px; }
  .ident { flex: 1; min-width: 0; }
  .code { display: flex; align-items: center; gap: 12px; padding-top: 6px; font-size: 22px; font-weight: 800; letter-spacing: -0.02em; }
  .name { min-width: 0; overflow-wrap: anywhere; }
  .stats { display: flex; gap: 14px; flex-wrap: wrap; padding: 4px 16px 10px; margin: 0; font-size: 14px; border-bottom: 1px solid var(--line); }
  .scroll { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 12px 16px 24px; }
  .search { margin-bottom: 8px; }
  .floor-title { display: flex; justify-content: space-between; font-size: 12px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: var(--text-2); margin: 18px 2px 8px; }
  .tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(92px, 1fr)); gap: 6px; }
  .tile {
    display: grid; gap: 2px; min-height: 56px; padding: 8px 10px; text-align: left; border-radius: 10px;
    border: 1px solid var(--line); background: var(--surface); min-width: 0;
  }
  .tile:hover { border-color: var(--line-strong); }
  .tile-room { font-family: var(--mono); font-size: 17px; font-weight: 700; letter-spacing: -0.03em; overflow-wrap: anywhere; }
  .tile-status { font-size: 12px; font-weight: 600; color: var(--text-2); overflow-wrap: anywhere; }
  .tile-note { font-size: 11px; line-height: 1.25; color: var(--text-2); overflow-wrap: anywhere; }
  .tile.free { background: var(--free-soft); border-color: transparent; } .tile.free .tile-status { color: var(--free); }
  .tile.soon { background: var(--soon-soft); border-color: transparent; } .tile.soon .tile-status { color: var(--soon); }
  .tile.busy .tile-status { color: var(--busy); }
  .tile.busy .tile-room { color: var(--text-2); }
  .tile.busy { background-image: repeating-linear-gradient(135deg, transparent 0 6px, var(--surface-2) 6px 8px); }
  .none { font-size: 14px; margin: 8px 2px; }
  .week { margin-top: 8px; }
</style>
