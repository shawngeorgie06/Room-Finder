<script>
  import { app, openRoom, togglePin, isPinned, buildingName } from '../lib/app.svelte.js';
  import { roomStatus, windowFit } from '../lib/status.js';
  import Icon from './Icon.svelte';
  let { room, scope = 'rooms', extra = '' } = $props();
  const status = $derived(roomStatus(room, app.soon));
  const pinned = $derived(isPinned(room.building, room.room));
  const name = $derived(buildingName(room.building));
  const fit = $derived(windowFit(room));
  const key = $derived(JSON.stringify([room.building, String(room.room)]));
</script>

<li class="room" class:busy={status.kind === 'busy'} data-room-key={key}>
  <button type="button" class="row" data-focus-key="{scope}:{key}" onclick={() => openRoom(room.building, room.room)}
    aria-label="{room.building} {room.room}, {status.text}{fit ? `. ${fit}` : ''}{extra ? `. ${extra}` : ''}. Open schedule.">
    <span class="main">
      <span class="title"><span class="bldg">{room.building}</span> {room.room}</span>
      <span class="sub">{[name, extra, fit].filter(Boolean).join(' · ') || ' '}</span>
    </span>
    <span class="status {status.kind}">{status.text}</span>
  </button>
  <button type="button" class="icon-btn star" aria-pressed={pinned} data-focus-key="pin:{key}"
    aria-label="{pinned ? 'Unsave' : 'Save'} {room.building} {room.room}" onclick={() => togglePin(room.building, room.room)}>
    <Icon name="star" filled={pinned} size={20} />
  </button>
</li>

<style>
  .room { display: flex; align-items: center; padding-right: 4px; }
  .room .row { flex: 1; min-width: 0; }
  .bldg { color: var(--text-2); font-weight: 500; }
  .title { font-size: 16px; }
  .busy .title { color: var(--text-2); }
  .star { flex: none; }
  .star[aria-pressed='true'] { color: var(--soon-dot); }
</style>
