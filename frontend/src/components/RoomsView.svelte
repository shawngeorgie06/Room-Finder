<script>
  import { app, setBuildingFilter, copyText } from '../lib/app.svelte.js';
  import { announce } from '../lib/announce.js';
  import { freeCount } from '../lib/status.js';
  import Icon from './Icon.svelte';
  import WhenBar from './WhenBar.svelte';
  import RoomRow from './RoomRow.svelte';
  import { buildingColour } from '../lib/palette.js';

  let copied = $state(false);
  const rooms = $derived(app.saved ? app.savedList : app.freeRooms);
  const chips = $derived(app.buildings.map(b => ({ code: b.building, count: freeCount(b) })));
  const pinFirst = list => [...list].sort((a, b) => app.pins.includes(`${b.building}|${b.room}`) - app.pins.includes(`${a.building}|${a.room}`));
  const count = $derived(app.saved
    ? `${rooms.length} saved ${rooms.length === 1 ? 'room' : 'rooms'}`
    : `${rooms.length} ${rooms.length === 1 ? 'room' : 'rooms'} free${app.freeAllDay ? ' for the rest of the day' : ''}`);

  function setSaved(on) {
    app.saved = on;
    announce(on ? 'Showing saved rooms.' : 'Showing free rooms.');
  }
  async function share() {
    // On failure copyText has already offered the link to copy by hand.
    if (!(await copyText(location.href))) return;
    copied = true;
    announce('Link copied.');
    setTimeout(() => (copied = false), 2000);
  }
</script>

<div class="top">
  <h1 class="sr-only">Rooms</h1>
  <WhenBar />
  <div class="toolbar">
    <div class="segmented" role="group" aria-label="Which rooms">
      <button type="button" aria-pressed={!app.saved} onclick={() => setSaved(false)}>Free</button>
      <button type="button" aria-pressed={app.saved} onclick={() => setSaved(true)}>Saved</button>
    </div>
    <div class="actions">
      <button type="button" class="btn small" onclick={share}><Icon name={copied ? 'check' : 'share'} size={16} />{copied ? 'Copied' : 'Share'}</button>
      <button type="button" class="btn small" data-focus-key="filters" onclick={() => (app.filtersOpen = true)}><Icon name="filter" size={16} />Filters</button>
    </div>
  </div>
  {#if !app.saved}
    <div class="chips" role="group" aria-label="Building">
      <button type="button" class="chip" aria-pressed={!app.query.building} onclick={() => setBuildingFilter('')}>All</button>
      {#each chips as chip (chip.code)}
        <button type="button" class="chip" style="--b:{buildingColour(chip.code)}" aria-pressed={app.query.building === chip.code} onclick={() => setBuildingFilter(chip.code)}><span class="swatch" aria-hidden="true"></span>{chip.code}{' '}<span class="count num">{chip.count}</span></button>
      {/each}
    </div>
  {/if}
</div>

<p class="count-line" id="rooms-count">{#if app.shown || app.saved}<span class="big num">{rooms.length}</span> <span class="rest">{count.replace(/^\d+ /, '')}</span>{/if}</p>

<div class="group" id="rooms-list">
  {#if !app.shown && !app.saved}
    <p class="empty muted">{app.data.phase === 'loading' ? 'Loading rooms…' : "Rooms will appear once the schedule loads."}</p>
  {:else if !rooms.length}
    <div class="empty">
      <p>{app.saved ? 'No saved rooms yet.' : 'No rooms are free for this time.'}</p>
      <p class="muted">{app.saved ? 'Tap the star on any room to save it here.' : 'Try a different time or building.'}</p>
    </div>
  {:else}
    <ul class="list">
      {#each pinFirst(rooms) as room (`${room.building}|${room.room}`)}
        <RoomRow {room} extra={room.missingFromSchedule || room.availabilityUnknown ? '' : app.saved && room.capacity ? `${room.capacity} seats` : ''} />
      {/each}
    </ul>
  {/if}
</div>

<style>
  .toolbar { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; margin-bottom: 10px; }
  .actions { display: flex; gap: 6px; }
  .actions .btn { min-height: 44px; } /* touch targets */
  .count-line { display: flex; align-items: baseline; gap: 8px; margin: 18px 2px 10px; min-height: 1em; }
  .big { font-size: 40px; font-weight: 800; line-height: 0.9; letter-spacing: -0.04em; }
  .rest { font-size: 16px; font-weight: 600; color: var(--text-2); }
  .swatch { width: 9px; height: 9px; border-radius: 2px; background: var(--b); margin-right: 6px; }
  .empty { padding: 28px 16px; text-align: center; }
  .empty p { margin: 0 0 4px; }
</style>
