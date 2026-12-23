<script>
  import { app, setBuildingFilter, copyText, currentSpan, currentSpanError, setSpan, editFilters, viewMap } from '../lib/app.svelte.js';
  import { announce } from '../lib/announce.js';
  import { TERMINAL_PHASE } from '../lib/status-text.js';
  import { freeCount, byMostFree } from '../lib/status.js';
  import { tick } from 'svelte';
  import Icon from './Icon.svelte';
  import WhenBar from './WhenBar.svelte';
  import Spans from './Spans.svelte';
  import RoomRow from './RoomRow.svelte';
  import { buildingColour } from '../lib/palette.js';

  let copied = $state(false);
  const rooms = $derived(app.saved ? app.savedList : app.freeRooms);
  const chips = $derived(app.buildings.map(b => ({ code: b.building, count: freeCount(b) })));
  const isPin = r => app.pins.includes(`${r.building}|${r.room}`);
  // Free rooms: saved ones first, then the longest until the next class.
  const ordered = $derived(app.saved ? rooms : [...rooms].sort((a, b) => isPin(b) - isPin(a) || byMostFree(a, b)));
  const order = $derived(rooms.some(isPin) ? 'Saved first, then longest free' : 'Longest free first');
  // The building these rooms are in, which a failed request leaves as it was.
  const shownIn = $derived(app.shown?.query.building);
  const where = $derived(shownIn ? ` in ${shownIn}` : '');
  const count = $derived(app.saved
    ? `${rooms.length} saved ${rooms.length === 1 ? 'room' : 'rooms'}`
    : `${rooms.length} ${rooms.length === 1 ? 'room' : 'rooms'} free${app.freeAllDay ? ' for the rest of the day' : ''}${where}`);
  const spanError = $derived(currentSpanError());

  function setSaved(on) {
    app.saved = on;
    announce(on ? 'Showing saved rooms.' : 'Showing free rooms.');
  }
  let countLine = $state(), chipRow = $state();
  // An empty list's button goes away with it: focus lands on the new count.
  async function widen(change) {
    change();
    await tick();
    countLine?.focus({ preventScroll: true });
  }
  // Arriving with a building chosen (a link, or the map): its chip is in view.
  let chipSeen = false;
  $effect(() => {
    if (chipSeen || !chipRow || !chips.length) return;
    chipSeen = true;
    const chip = chipRow.querySelector('[aria-pressed="true"]');
    if (chip) chipRow.scrollLeft = chip.offsetLeft - chipRow.offsetLeft - 16;
  });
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
  {#if !app.saved}
    <Spans wide />
    {#if spanError}<p class="notice warn" role="alert">{spanError}</p>{/if}
  {/if}
  <div class="toolbar">
    <div class="segmented" role="group" aria-label="Which rooms">
      <button type="button" aria-pressed={!app.saved} onclick={() => setSaved(false)}>Free</button>
      <button type="button" aria-pressed={app.saved} onclick={() => setSaved(true)}>Saved</button>
    </div>
    <div class="actions">
      <button type="button" class="btn small" onclick={share}><Icon name={copied ? 'check' : 'share'} size={16} /><span class="share-text">{copied ? 'Copied' : 'Share'}</span></button>
      <button type="button" class="btn small" data-focus-key="filters" onclick={() => (app.filtersOpen = true)}><Icon name="filter" size={16} />Filters</button>
    </div>
  </div>
  {#if !app.saved}
    <div class="chips" role="group" aria-label="Building" bind:this={chipRow}>
      <button type="button" class="chip" aria-pressed={!app.query.building} onclick={() => setBuildingFilter('')}>All</button>
      {#each chips as chip (chip.code)}
        <button type="button" class="chip" style="--b:{buildingColour(chip.code)}" aria-pressed={app.query.building === chip.code} onclick={() => setBuildingFilter(chip.code)}><span class="swatch" aria-hidden="true"></span>{chip.code}{' '}<span class="count num">{chip.count}</span></button>
      {/each}
    </div>
  {/if}
</div>

<div class="results">
  <div class="tally">
    <p class="count-line" id="rooms-count" tabindex="-1" bind:this={countLine}>{#if app.shown || app.saved}<span class="big num">{rooms.length}</span> <span class="rest">{count.replace(/^\d+ /, '')}</span>{/if}</p>
    {#if !app.saved && rooms.length > 1}<p class="order muted">{order}</p>{/if}
  </div>
  <button type="button" class="btn small to-map" data-focus-key="view-map" onclick={viewMap}><Icon name="map" size={18} />View map</button>
</div>

<div class="group" id="rooms-list">
  {#if !app.shown && !app.saved}
    <p class="empty muted">{app.data.phase === 'loading' ? 'Loading rooms…' : TERMINAL_PHASE(app.data.phase) ? 'Change the time above to see rooms.' : 'Rooms will appear once the schedule loads.'}</p>
  {:else if !rooms.length}
    <div class="empty">
      {#if app.saved}
        <p>No saved rooms yet.</p>
        <p class="muted">Tap the star on any room to save it here.</p>
        <div class="ways"><button type="button" class="btn" onclick={() => widen(() => setSaved(false))}>Browse free rooms</button></div>
      {:else}
        <p>{app.freeAllDay ? `No rooms${where} stay free for the rest of the day.` : `No rooms${where} are free for this time.`}</p>
        <p class="muted">Try one of these to see more rooms.</p>
        <div class="ways">
          {#if app.freeAllDay}<button type="button" class="btn" onclick={() => widen(() => (app.freeAllDay = false))}>Include rooms with later classes</button>
          {:else if currentSpan() !== 'now'}<button type="button" class="btn" onclick={() => widen(() => setSpan('now'))}>Free for any length</button>{/if}
          {#if app.query.building}<button type="button" class="btn" onclick={() => widen(() => setBuildingFilter(''))}>Show all buildings</button>{/if}
          <button type="button" class="btn" onclick={editFilters}>Change time</button>
        </div>
      {/if}
    </div>
  {:else}
    <ul class="list">
      {#each ordered as room (`${room.building}|${room.room}`)}
        <RoomRow {room} extra={room.missingFromSchedule || room.availabilityUnknown ? '' : app.saved && room.capacity ? `${room.capacity} seats` : ''} />
      {/each}
    </ul>
  {/if}
</div>

<style>
  .toolbar { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; margin-bottom: 10px; }
  .actions { display: flex; gap: 8px; }
  .actions .btn { min-height: 44px; min-width: 44px; } /* touch targets */
  /* Small phones: Share keeps its name for screen readers and leaves the row to the list. */
  @media (max-width: 350px) {
    .share-text { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  }
  /* Phones: the count and the way to the map stay in reach down a long list. */
  .results {
    position: sticky; top: calc(var(--topbar-h) + env(safe-area-inset-top)); z-index: 5;
    display: flex; align-items: center; justify-content: space-between; gap: 12px;
    margin: 4px -16px 0; padding: 6px 16px; background: var(--bg);
  }
  .tally { min-width: 0; margin: 0 2px; }
  .count-line { margin: 0; min-height: 1em; line-height: 1.25; outline: none; }
  .to-map {
    flex: none; min-height: 44px; padding: 0 12px;
    scroll-margin: calc(var(--topbar-h) + env(safe-area-inset-top)) 0 calc(var(--tabbar-h) + env(safe-area-inset-bottom) + 8px);
  }
  .order { margin: 4px 0 0; font-size: 13px; line-height: 1.3; }
  .big { font-size: 26px; font-weight: 800; line-height: 1; letter-spacing: -0.04em; }
  .ways { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; margin-top: 16px; }
  /* On its side a phone has no height to give up to a pinned row. */
  @media (orientation: landscape) and (max-height: 520px) { .results { position: static; } }
  @media (min-width: 900px) {
    .results { position: static; margin: 18px 0 0; padding: 0 0 10px; }
    .big { font-size: 40px; }
    .to-map { display: none; } /* the sidebar already has both */
  }
  .rest { font-size: 16px; font-weight: 600; color: var(--text-2); }
  .swatch { width: 9px; height: 9px; border-radius: 2px; background: var(--b); margin-right: 6px; }
  .empty { padding: 28px 16px; text-align: center; }
  .empty p { margin: 0 0 4px; }
</style>
