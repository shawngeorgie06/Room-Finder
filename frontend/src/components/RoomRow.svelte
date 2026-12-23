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
  // The figure to compare rooms by: how long until the next class.
  const left = $derived(!['free', 'soon'].includes(status.kind) ? '' : room.minutes_until_next === null ? 'Rest of day' : status.detail);
  // How much of the next three hours the room stays free; the words say the same.
  const runway = $derived(['free', 'soon'].includes(status.kind)
    ? (room.minutes_until_next === null ? 1 : Number.isFinite(room.minutes_until_next) ? Math.min(1, room.minutes_until_next / 180) : null)
    : null);
</script>

<li class="room" class:busy={status.kind === 'busy'} data-room-key={key}>
  <button type="button" class="row" data-focus-key="{scope}:{key}" onclick={() => openRoom(room.building, room.room)}
    aria-label="{room.building} {room.room}, {status.text}{left && status.detail ? `. ${status.detail} until the next class` : ''}{fit ? `. ${fit}` : ''}{extra ? `. ${extra}` : ''}. Open schedule.">
    <Badge code={room.building} />
    <span class="title mono">{room.room}</span>
    {#if left}<span class="left num">{left}</span>{/if}
    <span class="status {status.kind}">{room.minutes_until_next === null && left ? 'No more classes' : status.text}</span>
    {#if runway !== null}<span class="runway {status.kind}" aria-hidden="true"><span style="width:{Math.max(6, runway * 100)}%"></span></span>{/if}
    <span class="sub">{[name, extra, fit].filter(Boolean).join(' · ') || ' '}</span>
  </button>
  <button type="button" class="icon-btn star" aria-pressed={pinned} data-focus-key="pin:{key}"
    aria-label="{pinned ? 'Unsave' : 'Save'} {room.building} {room.room}" onclick={() => togglePin(room.building, room.room)}>
    <Icon name="star" filled={pinned} size={20} />
  </button>
</li>

<style>
  .room { display: flex; align-items: center; padding-right: 4px; container-type: inline-size; }
  @media (max-width: 899px) { .room .row { contain-intrinsic-size: auto 88px; } } /* its height, while off screen */
  /* The time left sits in one right-aligned column, so a glance down it compares
     rooms; its bar is under it and the sentence beside it says until when. */
  .room .row {
    flex: 1; min-width: 0; min-height: 64px;
    display: grid; grid-template: 'badge title left left' 'badge status status bar' 'badge sub sub sub' / auto auto minmax(0, 1fr) auto;
    align-items: center; gap: 4px 12px;
  }
  .room :global(.badge) { grid-area: badge; align-self: start; margin-top: 2px; max-width: 5.5em; }
  .title { grid-area: title; font-size: 20px; line-height: 1.1; }
  .left { grid-area: left; justify-self: end; font-size: 18px; font-weight: 700; line-height: 1.1; white-space: nowrap; }
  .status { grid-area: status; min-width: 0; white-space: normal; }
  .runway { grid-area: bar; justify-self: end; }
  .sub { grid-area: sub; }
  /* Narrow phones: the time left takes a line of its own, with its bar across the next. */
  @container (max-width: 300px) {
    .room .row { grid-template: 'badge title' 'badge left' 'badge bar' 'badge status' 'badge sub' / auto minmax(0, 1fr); }
    .left { justify-self: start; }
    .room .runway { justify-self: stretch; width: auto; }
    .room :global(.badge) { width: 5.5em; } /* every time starts at one edge, however long the code */
  }
  /* Room to spare: name and status share the second line. */
  @container (min-width: 481px) {
    .room .row { grid-template: 'badge title status left' 'badge sub sub bar' / auto minmax(0, 1fr) auto 8em; gap: 4px 16px; }
    .status { white-space: nowrap; }
    .room :global(.badge) { align-self: center; margin-top: 0; }
  }
  /* A row reached with Tab stops clear of the bars pinned above and below it. */
  .row, .star { scroll-margin: calc(var(--topbar-h) + env(safe-area-inset-top) + 72px) 0 calc(var(--tabbar-h) + env(safe-area-inset-bottom) + 12px); }
  .busy .title { color: var(--text-2); }
  .runway { display: block; width: 72px; height: 4px; border-radius: 2px; background: var(--surface-2); overflow: hidden; }
  @container (max-width: 360px) { .runway { width: 48px; } } /* the sentence beside it stays on one line */
  .runway span { display: block; height: 100%; border-radius: 2px; background: var(--free-dot); }
  .runway.soon span { background: var(--soon-dot); }
  .star { flex: none; color: var(--text-3); }
  .star[aria-pressed='true'] { color: var(--soon-dot); }
</style>
