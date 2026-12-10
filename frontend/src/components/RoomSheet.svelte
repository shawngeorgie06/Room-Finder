<script>
  import { tick } from 'svelte';
  import { app, closeRoom, togglePin, isPinned, buildingName, copyText, contextParts } from '../lib/app.svelte.js';
  import { roomStatus } from '../lib/status.js';
  import { clockFull, clock } from '../lib/time.js';
  import { roomParams } from '../lib/urlstate.js';
  import { announce } from '../lib/announce.js';
  import Sheet from './Sheet.svelte';
  import Icon from './Icon.svelte';
  import Timeline from './Timeline.svelte';
  import Badge from './Badge.svelte';
  import SurfaceStatus from './SurfaceStatus.svelte';

  const target = $derived(app.room);
  const entry = $derived(app.shown?.detail && target && app.shown.detail.building === target.building && app.shown.detail.room === target.room ? app.shown.detail : null);
  const data = $derived(entry?.data ?? null);
  const missing = $derived(!!entry && entry.data === null);
  const facts = $derived(data ? { ...data, empty: !data.occupied_now } : null);
  const status = $derived(facts ? roomStatus(facts, app.soon) : null);
  const parts = $derived(contextParts());
  const marker = $derived(parts.preview ? 'Selected time' : parts.offline ? 'Last known' : 'Now');
  const pinned = $derived(target ? isPinned(target.building, target.room) : false);
  const nowIndex = $derived(data ? data.classes.findIndex(c => c.is_current || c.end_min > data.now_min) : -1);
  const name = $derived(target ? buildingName(target.building) : '');
  let copied = $state(false);
  let scroller = $state();
  let positioned = null; // the scroller element already opened at the selected time

  const next = $derived.by(() => {
    if (!data) return '';
    if (data.occupied_now) {
      if (Number.isFinite(data.available_from_min)) {
        return Number.isFinite(data.available_until_min)
          ? `Free from ${clockFull(data.available_from_min)} to ${clockFull(data.available_until_min)}`
          : `Free from ${clockFull(data.available_from_min)} for the rest of the day`;
      }
      return "We can't tell when it's free next.";
    }
    if (data.minutes_until_next === null) return 'No more classes today';
    const upcoming = data.next_class;
    if (upcoming) return `Then ${upcoming.course || 'a class'} until ${clockFull(upcoming.end_min)}`;
    return '';
  });

  // Open each class list at the selected time once; later refreshes never move
  // the reader. Keyed on the element: a list rebuilt after a rollback (a failed
  // confirmation, then Retry) is a new list and opens at the time again.
  $effect(() => {
    if (!data || !scroller || positioned === scroller) return;
    positioned = scroller;
    tick().then(() => {
      const mark = scroller.querySelector('[data-now-marker]');
      scroller.scrollTop = mark ? Math.max(0, mark.offsetTop - 8) : 0;
    });
  });

  async function copyLink() {
    const url = new URL(location.href);
    const params = new URLSearchParams(url.search);
    params.delete('room'); params.delete('roomBuilding');
    for (const [k, v] of Object.entries(roomParams(target))) params.set(k, v);
    url.search = params.toString();
    // On failure copyText has already offered the link to copy by hand.
    if (!(await copyText(url.href))) return;
    copied = true;
    announce('Link to this room copied.');
    setTimeout(() => (copied = false), 1500);
  }
</script>

<Sheet kind="side" label="Room {target.building} {target.room}" onclose={closeRoom} id="room-sheet" initial="self">
  <header class="head">
    <div class="ident">
      <p class="building"><Badge code={target.building} size="md" />{#if name}<span><span class="sr-only"> · </span>{name}</span>{/if}</p>
      <h2 class="room mono" id="room-title">{target.room}</h2>
    </div>
    <div class="tools">
      <button type="button" class="icon-btn" aria-pressed={pinned} aria-label={pinned ? 'Unsave room' : 'Save room'} onclick={() => togglePin(target.building, target.room)}>
        <Icon name="star" filled={pinned} />
      </button>
      <button type="button" class="icon-btn" aria-label="Copy link to this room" onclick={copyLink}><Icon name={copied ? 'check' : 'link'} /></button>
      <button type="button" class="icon-btn" aria-label="Close room" data-close onclick={closeRoom}><Icon name="close" /></button>
    </div>
  </header>

  <SurfaceStatus />

  <div class="answer" id="room-status">
    {#if status}
      <p class="status-line"><span class="status {status.kind}">{status.text}</span>{#if status.detail && status.kind !== 'busy'}<span class="faint">{' · '}{status.detail} left</span>{/if}</p>
      <p class="next muted">{[next, data.capacity ? `${data.capacity} seats` : ''].filter(Boolean).join(' · ')}</p>
    {:else if missing}
      <p class="status-line"><span class="status unknown">Not in this schedule</span></p>
      <p class="next muted">This room isn't in the current schedule. If you saved it, it stays saved.</p>
    {:else if app.terminal}
      <p class="status-line"><span class="status unknown">Your filters need a fix</span></p>
    {:else if ['loading', 'refreshing'].includes(app.data.phase) || app.data.busy}
      <p class="status-line muted">Loading…</p>
    {:else}
      <p class="status-line"><span class="status unknown">Schedule unavailable</span></p>
      <p class="next muted">Couldn't load this room's schedule.</p>
    {/if}
  </div>

  {#if data}
    <div class="day">
      <h3 class="day-title">{data.weekday}{parts.preview ? '' : ''}</h3>
      <Timeline classes={data.classes} nowMin={data.now_min} label={marker} />
    </div>
    <div class="classes" bind:this={scroller} id="room-classes">
      {#if !data.classes.length}
        <p class="none muted">No classes are scheduled here on {data.weekday}. The room may still be locked.</p>
      {:else}
        <ol class="class-list">
          {#each data.classes as c, i (i)}
            {#if i === nowIndex}<li class="now-mark" data-now-marker><span>{marker} · {clockFull(data.now_min)}</span></li>{/if}
            <li class="class" class:past={!c.is_current && c.end_min <= data.now_min} class:current={c.is_current} data-past={!c.is_current && c.end_min <= data.now_min ? 'true' : undefined}>
              <span class="when num">{clock(c.start_min)}–{clockFull(c.end_min)}</span>
              <span class="what">{#if c.is_current}<span class="tag">In session</span>{/if}{[c.course, c.title].filter(Boolean).join(' · ') || 'Class'}</span>
              {#if c.instructor}<span class="who muted">{c.instructor}</span>{/if}
            </li>
          {/each}
          {#if nowIndex === -1}<li class="now-mark" data-now-marker><span>{marker} · {clockFull(data.now_min)}</span></li>{/if}
        </ol>
      {/if}
    </div>
  {/if}
</Sheet>

<style>
  .head { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 0 8px; padding: 10px 8px 6px 16px; }
  .ident { display: contents; }
  .building { grid-column: 1; grid-row: 1; }
  .tools { grid-column: 2; grid-row: 1; }
  .room { grid-column: 1 / -1; grid-row: 2; padding-right: 8px; }
  .building { display: flex; align-items: center; gap: 8px; margin: 4px 0 0; font-size: 14px; font-weight: 600; color: var(--text-2); overflow-wrap: anywhere; }
  .room { margin-top: 2px; font-size: clamp(32px, 11vw, 44px); font-weight: 700; line-height: 1; letter-spacing: -0.05em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .tools { display: flex; flex: none; }
  .tools [aria-pressed='true'] { color: var(--soon-dot); }
  .answer { padding: 2px 16px 12px; }
  .status-line { margin: 0; font-size: 18px; }
  .status-line .status { font-size: 20px; font-weight: 700; }
  .status-line .status::before { width: 11px; height: 11px; }
  .next { margin: 4px 0 0; font-size: 14px; }
  .day { padding: 12px 16px 4px; border-top: 1px solid var(--line); }
  .day-title { font-size: 12px; font-weight: 700; letter-spacing: 0.09em; text-transform: uppercase; color: var(--text-2); margin-bottom: 10px; }
  .classes { position: relative; flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 4px 16px 16px; }
  .class-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 2px; }
  .class { display: grid; gap: 1px; padding: 10px 0; border-bottom: 1px solid var(--line); }
  .class.past { opacity: 0.5; }
  .class.current { margin: 0 -10px; padding: 10px; border-radius: 10px; border-bottom-color: transparent; background: var(--busy-soft); }
  .when { font-family: var(--mono); font-size: 13px; font-weight: 700; letter-spacing: -0.02em; }
  .what { font-size: 15px; overflow-wrap: anywhere; }
  .who { font-size: 13px; }
  .tag { display: inline-block; margin-right: 6px; padding: 0 6px; border-radius: 4px; background: var(--busy-soft); color: var(--busy); font-size: 12px; font-weight: 600; }
  .now-mark { display: flex; align-items: center; gap: 8px; padding: 8px 0; color: var(--brand); font-size: 12px; font-weight: 800; letter-spacing: 0.06em; text-transform: uppercase; }
  .now-mark::before { content: ''; width: 8px; height: 8px; border-radius: 50%; background: var(--brand); }
  .now-mark::after { content: ''; flex: 1; height: 2px; background: var(--brand); border-radius: 1px; }
  .none { padding: 16px 0; margin: 0; }
  @media (min-width: 900px) { .classes { padding-bottom: 24px; } }
</style>
