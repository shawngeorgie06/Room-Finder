<script>
  import { app, openRoom, togglePin, isPinned, buildingName } from '../lib/app.svelte.js';
  import { roomStatus, windowFit } from '../lib/status.js';
  import Icon from './Icon.svelte';
  import Badge from './Badge.svelte';
  let { room, scope = 'rooms', extra = '' } = $props();
  const status = $derived(roomStatus(room, app.soon));
  const pinned = $derived(isPinned(room.building, room.room));
  const name = $derived(buildingName(room.building));
  const fit = $derived(windowFit(room));
  const key = $derived(JSON.stringify([room.building, String(room.room)]));
  // How much of the next three hours the room stays free; the words say the same.
  const runway = $derived(['free', 'soon'].includes(status.kind)
    ? (room.minutes_until_next === null ? 1 : Number.isFinite(room.minutes_until_next) ? Math.min(1, room.minutes_until_next / 180) : null)
    : null);
</script>

<li class="room" class:busy={status.kind === 'busy'} data-room-key={key}>
  <button type="button" class="row" data-focus-key="{scope}:{key}" onclick={() => openRoom(room.building, room.room)}
    aria-label="{room.building} {room.room}, {status.text}{fit ? `. ${fit}` : ''}{extra ? `. ${extra}` : ''}. Open schedule.">
    <Badge code={room.building} />
    <span class="main">
      <span class="title mono">{room.room}</span>
      <span class="sub">{[name, extra, fit].filter(Boolean).join(' · ') || ' '}</span>
    </span>
    <span class="state">
      <span class="status {status.kind}">{status.text}</span>
      {#if runway !== null}<span class="runway {status.kind}" aria-hidden="true"><span style="width:{Math.max(6, runway * 100)}%"></span></span>{/if}
    </span>
  </button>
  <button type="button" class="icon-btn star" aria-pressed={pinned} data-focus-key="pin:{key}"
    aria-label="{pinned ? 'Unsave' : 'Save'} {room.building} {room.room}" onclick={() => togglePin(room.building, room.room)}>
    <Icon name="star" filled={pinned} size={20} />
  </button>
</li>

<style>
  .room { display: flex; align-items: center; padding-right: 4px; container-type: inline-size; }
  .room .row {
    flex: 1; min-width: 0; min-height: 64px;
    display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 4px 14px;
  }
  /* Phone-width rows: the identifier keeps the whole text column and the
     status goes under it, wrapping rather than spilling into the star. */
  @container (max-width: 480px) {
    .room .row { grid-template-columns: auto minmax(0, 1fr); gap: 4px 12px; }
    .room .state { grid-column: 2; display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; min-width: 0; }
    .room .runway { width: 48px; }
    .room .state .status { white-space: normal; }
    .room :global(.badge) { align-self: start; margin-top: 4px; max-width: 5.5em; }
  }
  .title { font-size: 20px; font-weight: 700; line-height: 1.1; }
  .busy .title { color: var(--text-2); }
  .state { display: grid; justify-items: end; gap: 6px; flex: none; }
  .runway { display: block; width: 72px; height: 4px; border-radius: 2px; background: var(--surface-2); overflow: hidden; }
  .runway span { display: block; height: 100%; border-radius: 2px; background: var(--free-dot); }
  .runway.soon span { background: var(--soon-dot); }
  .star { flex: none; color: var(--text-3); }
  .star[aria-pressed='true'] { color: var(--soon-dot); }
</style>
