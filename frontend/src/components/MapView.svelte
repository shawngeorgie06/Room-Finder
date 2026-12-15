<script>
  // The Campus tab: the map fills the view and one panel floats on it, left on
  // desktop and a sheet on phones. The panel lists every building (the route
  // that never needs the map), and a row opens that building's full panel, as
  // the Buildings tab did. A pill on the map is the quick look: it swaps the
  // list for the building's card, which links to the same full panel.
  import { app, openBuilding, openRoom, selectMapBuilding, clearMapBuilding, SPANS, currentSpan, setSpan, contextParts } from '../lib/app.svelte.js';
  import { freeCount, fitsQuery, byMostFree, roomStatus, buildingBand } from '../lib/status.js';
  import { buildingPoint, distanceTo, formatDistance, locationQuality, requestLocation, usablePosition, isPositionStale } from '../lib/geo.js';
  import { panelFloor } from '../lib/search.js';
  import { heatShape } from '../lib/store.js';
  import { announce } from '../lib/announce.js';
  import { tick, onMount } from 'svelte';
  import { fly, fade } from 'svelte/transition';
  import { cubicOut } from 'svelte/easing';
  import { queryKey } from '../lib/store.js';
  import CampusMap from './CampusMap.svelte';
  import Icon from './Icon.svelte';
  import WhenBar from './WhenBar.svelte';

  const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  let map = $state();
  let panel = $state();
  let status = $state({ state: 'loading', message: 'Loading map. You can use the building list while waiting.', fallback: true });
  let geoNote = $state('');
  let collapsed = $state(false); // phones: the sheet folded down to show the whole map
  let wrap = $state(), topFloat = $state();
  let sheetH = $state(0); // phones: the sheet's height, bounded so the map keeps room for its controls
  let stacked = $state(false), stackTop = $state(0); // narrow desktop: the bar spans the map, the panel sits below
  let cramped = $state(false); // phones on their side: no room for the zoom buttons above the open sheet
  let covered = $state(false); // shorter still: no map to speak of, not even room for its credits
  let tight = $state(false); // phones: too little sheet for a fixed header, so the whole sheet scrolls as one
  let pinFoot = $state(false); // tight, but tall enough that the card's button can stay pinned below
  const problem = $derived(!['ready', 'loading'].includes(status.state));
  const span = $derived(currentSpan());
  // A quick-filter error shows only while its query is the one on screen.
  const spanError = $derived(app.spanError && app.spanErrorFor === queryKey(app.query) ? app.spanError : '');
  const reduced = () => !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const wideQuery = globalThis.matchMedia?.('(min-width: 900px)');
  let isWide = $state(!!wideQuery?.matches);
  const wide = () => isWide;
  const motion = (d = 220) => (reduced() ? 0 : d);

  // Map or Satellite, remembered on this device only.
  let mode = $state((() => { try { return localStorage.getItem('rf_map_mode') === 'satellite' ? 'satellite' : 'map'; } catch { return 'map'; } })());
  function setMode(next) {
    mode = next;
    try { localStorage.setItem('rf_map_mode', next); } catch { /* private mode: this visit only */ }
    announce(next === 'satellite' ? 'Satellite view.' : 'Map view.');
  }

  /** The room the bar and panel take, measured, for fitting and gliding the map. */
  function fit() {
    if (!wrap) return {};
    const W = wrap.getBoundingClientRect();
    const top = topFloat ? topFloat.getBoundingClientRect().bottom - W.top + 16 : 24;
    const P = panel?.getBoundingClientRect();
    if (wide()) return { top, left: P ? P.right - W.left + 24 : 24, right: 40, bottom: 56 };
    // Always framed for the open sheet (sheetH is its open height), so a fit made
    // while it is folded (a late font, say) matches the one Back makes later.
    const open = sheetH || (P ? W.bottom - P.top : 0);
    return { top, left: 64, right: 24, bottom: open + 40 }; // left: the zoom buttons
  }
  /** The floating UI over the map, where a pill could never be tapped. */
  function obstacles() {
    // The bar's parts one by one (its row is mostly see-through), and the panel as
    // the box it is: its content can scroll far past its edges, but it clips it.
    const floats = [topFloat, wrap?.querySelector('.float .modes')].filter(Boolean).flatMap(el => [...el.children].map(c => c.getBoundingClientRect()));
    return panel ? floats.concat([panel.getBoundingClientRect()]) : floats;
  }
  // Phones: the sheet takes about half the map but always leaves the bar,
  // its warnings and the zoom buttons a clear band above it.
  function measure() {
    // Desktop with a narrow map area (a small window beside the sidebar): the
    // bar would be squeezed beside the panel, so it takes the full width instead.
    stacked = !!wrap && wide() && wrap.clientWidth < 1000;
    stackTop = stacked && topFloat ? topFloat.offsetHeight + 28 : 0;
    tick().then(() => map?.declutter?.()); // the floating UI moved: re-place the pills around it
    if (!wrap) return;
    // Desktop: the panel runs from its top to 16px above the bottom of the map.
    if (wide()) { sheetH = 0; cramped = covered = false; setTight(wrap.clientHeight - panel?.offsetTop - 16); return; }
    const H = wrap.clientHeight;
    // The bar's full height, even where it is capped to scroll (below).
    const used = topFloat ? topFloat.offsetTop + topFloat.scrollHeight : 80;
    // 96: the zoom buttons and a margin. At least 140, unless the screen is so short
    // (a phone on its side) that 140 would reach up under the bar.
    // Never under 120 (handle, heading and a row): on a short screen with long
    // notices the bar gives way instead, scrolling within what is left.
    sheetH = Math.round(Math.max(Math.min(120, H * 0.6), Math.min(140, H - used - 8), Math.min(H * 0.44, H - used - 96))); // 44%: the map keeps the larger share
    // Too little map left for the zoom buttons: they wait for the sheet to fold,
    // rather than sit under the bar. The map, its pills and its credits stay until
    // there is no room for the credits either (two lines of them).
    const clear = H - used - sheetH; // normally 96
    cramped = clear < 80;
    covered = clear < 48;
    setTight(sheetH);
  }
  function setTight(room) {
    tight = !!panel && tooShort(room);
    // A pinned footer needs room beside it: under ~140px of scrolling section it
    // would cover the card's own rows, so it scrolls with them instead.
    const top = panel?.querySelector(':scope > .sheet-top')?.offsetHeight || 0;
    pinFoot = tight && room - top >= 140;
  }
  // What stays put above and below the list or card's scroll region (handle, warning,
  // header, footer). On a short screen with a warning and long notices, that can leave
  // the list no room at all; then the panel scrolls as one instead.
  function tooShort(room) {
    const section = panel?.querySelector(':scope > section');
    const scroller = section?.querySelector(':scope > .scroll');
    if (!section || !scroller) return false;
    // The map warning counts wherever it sits (in tight mode it scrolls with the
    // section), so moving it never flips the decision back.
    const note = panel.querySelector('.sheet-note');
    const fixed = [...panel.children, ...section.children].filter(el => el !== section && el !== scroller && el !== note).reduce((sum, el) => sum + el.offsetHeight, 0) + (note?.offsetHeight || 0);
    return room - fixed < 140;
  }
  // The sheet's fixed parts change with the warning and with list or card.
  $effect(() => { void problem; void code; void geoNote; void spanError; tick().then(measure); });
  onMount(() => {
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(wrap);
    if (topFloat) ro.observe(topFloat);
    if (panel) ro.observe(panel); // the sheet opening or folding moves what the pills must avoid
    // A sheet folded on a phone has no fold on desktop: it opens as the full panel.
    const onWide = () => { isWide = !!wideQuery?.matches; if (isWide) collapsed = false; measure(); };
    wideQuery?.addEventListener?.('change', onWide);
    return () => { ro.disconnect(); wideQuery?.removeEventListener?.('change', onWide); };
  });

  // ── The building list ──
  const totals = $derived(app.buildings.reduce((t, b) => ({ free: t.free + freeCount(b), all: t.all + b.total_rooms }), { free: 0, all: 0 }));
  const usable = $derived(usablePosition(app.position, app.now));
  const distance = b => (usable ? distanceTo(app.position, buildingPoint(b.building_metadata)) : null);
  const list = $derived.by(() => {
    const visible = app.hideFull ? app.buildings.filter(b => freeCount(b) > 0) : [...app.buildings];
    const byFree = (a, b) => freeCount(b) - freeCount(a) || a.building.localeCompare(b.building);
    if (app.buildingSort === 'distance' && usable) {
      return visible.sort((a, b) => {
        const da = distance(a), db = distance(b);
        if (da === null && db === null) return byFree(a, b);
        if (da === null) return 1;
        if (db === null) return -1;
        return da - db;
      });
    }
    return visible.sort(byFree);
  });

  async function sortBy(mode) {
    if (mode === 'distance') {
      if (!app.position || isPositionStale(app.position, Date.now())) {
        geoNote = 'Finding your location…';
        try { app.position = await requestLocation(); }
        catch (error) {
          geoNote = error?.code === 1 ? 'Location permission was denied, so buildings stay sorted by most free.' : "Couldn't get your location, so buildings stay sorted by most free.";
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
    announce(app.hideFull ? `Showing ${app.buildings.filter(b => freeCount(b) > 0).length} buildings with free rooms.` : `Showing all ${app.buildings.length} buildings.`);
  }

  // ── The chosen building ──
  const code = $derived(app.mapBuilding);
  const summary = $derived(app.buildings.find(b => b.building === code));
  const rooms = $derived((app.roster || []).filter(r => r.building === code));
  const open = $derived(rooms.filter(fitsQuery).sort(byMostFree));
  const floors = $derived([...new Set(rooms.map(panelFloor))].sort((a, b) => a - b).map(f => (f === 0 ? 'G' : String(f))));
  const floorWord = f => (f === 0 ? 'Ground' : `Floor ${f}`);

  // Today's hours from the weekly heatmap: how many rooms have a class each hour.
  const parts = $derived(contextParts());
  const heat = $derived(app.shown?.heatmap?.building === code && heatShape(app.shown.heatmap.data) ? app.shown.heatmap.data : null);
  const hours = $derived.by(() => {
    if (!heat) return [];
    const row = heat.days[DAYS.indexOf(parts.day)] || [];
    return heat.hours.map((h, i) => ({ h, n: row[i] ?? 0 })).filter(x => x.h >= 8 && x.h <= 21);
  });
  const nowHour = $derived(Number.parseInt(app.shown?.context?.at ?? '', 10));
  const hourWord = h => `${h % 12 || 12}${h < 12 ? 'a' : 'p'}`;

  let launcher = null; // what opened the card, for focus to return to
  async function choose(b, from = null) {
    collapsed = false;
    launcher = from;
    if (app.mapBuilding !== b.building) {
      selectMapBuilding(b.building);
      announce(`${b.building_metadata?.name || b.building}: ${freeCount(b)} rooms free.`);
    }
    await tick();
    map?.focusBuilding(b.building); // glide it into the part of the map the card leaves clear
    // Keyboard focus follows into the card it opened.
    if (from) panel?.querySelector('.b-head h2')?.focus();
  }
  async function back() {
    const was = code;
    clearMapBuilding();
    await tick();
    map?.refit(true);
    // Back to the pill or row that opened it; a hidden or removed pill falls back to the list row.
    const pill = launcher?.classList.contains('map-label') ? document.querySelector(`.map-label[data-code="${CSS.escape(was)}"]`) : null;
    // Then its list row; if that is filtered out (Hide full), the list's heading.
    const row = panel?.querySelector(`[data-focus-key="building:${CSS.escape(was)}"]`);
    // (Computed: a pill also hides with the whole map when the sheet covers it.)
    const shown = pill && pill.tabIndex >= 0 && getComputedStyle(pill).visibility !== 'hidden';
    (shown ? pill : row || panel?.querySelector('.l-head h2'))?.focus();
    launcher = null;
  }
  function pick(id) { setSpan(id); }
  // When the warning goes (a retry starting, or the map recovering on its own)
  // and its Retry button had focus, focus lands on the active map style.
  // Focus is tracked as it moves (focusin, and focusout to somewhere else), since
  // by the time the warning is gone the browser has already dropped it.
  let warningFocused = $state(false);
  // A rotation can move the warning: in or out of the scrolling section (tight), or
  // between the sheet and the bar (the desktop breakpoint). Focus that was on its Retry follows to the new one.
  $effect(() => {
    void tight; void isWide;
    if (!warningFocused) return;
    tick().then(() => {
      const here = document.activeElement;
      if (!here || here === document.body) wrap?.querySelector('[data-map-state] button')?.focus();
    });
  });
  $effect(() => {
    if (warningFocused && !problem) {
      warningFocused = false;
      tick().then(() => wrap?.querySelector('[aria-label="Map style"] [aria-pressed="true"]')?.focus());
    }
  });
</script>

{#snippet modes()}
  <div class="mode-buttons" role="group" aria-label="Map style">
    <button type="button" aria-pressed={mode === 'map'} onclick={() => setMode('map')}>Map</button>
    <button type="button" aria-pressed={mode === 'satellite'} onclick={() => setMode('satellite')}>Satellite</button>
  </div>
{/snippet}
<!-- Tight sheets: the warning scrolls with the section instead of taking fixed room. -->
{#snippet tightNote()}{#if problem && !isWide && !collapsed && tight}<div class="sheet-note">{@render mapStatus()}</div>{/if}{/snippet}
{#snippet mapStatus()}
  <div class="card note map-status" data-map-state={status.state}
    onfocusin={() => (warningFocused = true)} onfocusout={e => { if (e.relatedTarget) warningFocused = false; }}><p>{status.message}</p>
    {#if ['base-error', 'timeout', 'partial'].includes(status.state)}<button type="button" class="btn small" onclick={() => map?.retry()}>Retry map</button>
    {:else if status.state === 'lib-error'}<button type="button" class="btn small" onclick={() => location.reload()}>Reload page</button>{/if}
  </div>
{/snippet}

<h1 class="sr-only">Campus</h1>
<div class="map-wrap" class:collapsed class:stacked class:tight class:pin-foot={pinFoot} class:cramped class:covered class:satellite={mode === 'satellite'} data-map-status={status.state} bind:this={wrap}
  style="{sheetH ? `--sheet-h:${sheetH}px;` : ''}{stackTop ? `--stack-top:${stackTop}px;` : ''}">
  <CampusMap bind:this={map} buildings={app.buildings} selected={code} {mode} compact={!isWide} {fit} {obstacles} onselect={(b, button) => choose(b, button)} onstatus={s => (status = s)} />

  <div class="float top" bind:this={topFloat}>
    <div class="bar card">
      <WhenBar compact />
      <span class="rule" aria-hidden="true"></span>
      <div class="spans" role="group" aria-label="Free for">
        {#each SPANS as s (s.id)}
          <button type="button" aria-pressed={span === s.id} onclick={() => pick(s.id)}>{s.id === 'now' && parts.preview ? 'At start' : s.label}</button>
        {/each}
      </div>
    </div>
    {#if spanError}<p class="card note" role="alert" transition:fade={{ duration: motion(150) }}>{spanError}</p>{/if}
    {#if isWide}<div class="modes card">{@render modes()}</div>{/if}
    {#if problem && isWide}{@render mapStatus()}{/if}
  </div>

  <div class="card panel" bind:this={panel}>
    <div class="sheet-top">
      <button type="button" class="handle" aria-expanded={!collapsed} onclick={() => (collapsed = !collapsed)}>
        <span class="grip" aria-hidden="true"></span>
        <span class="sr-only">{collapsed ? 'Show the building list' : 'Show the whole map'}</span>
      </button>
      <!-- Phones: the style switch and any map warning live in the sheet, leaving the map clear. -->
      {#if !isWide}<div class="modes inline">{@render modes()}</div>{/if}
    </div>
    <!-- Only while the sheet is open: a folded sheet holds nothing Tab could reach and scroll to. -->
    {#if problem && !isWide && !collapsed && !tight}<div class="sheet-note">{@render mapStatus()}</div>{/if}

    {#if code}
      <section class="building" aria-label="{summary?.building_metadata?.name || code}" in:fly={{ x: 28, duration: motion(260), easing: cubicOut }}>
        {@render tightNote()}
        <header class="b-head">
          <button type="button" class="icon-btn back" aria-label="Back to all buildings" onclick={back}><Icon name="back" size={20} /></button>
          <div class="b-ident">
            <h2 tabindex="-1">{summary?.building_metadata?.name || code}</h2>
            <p class="muted">{code}{floors.length ? ` · Floors ${floors.join(', ')}` : ''}</p>
          </div>
          <span class="open mono">{open.length} open</span>
        </header>

        <!-- One scroll region for the day and the rooms, so the footer button always stays in reach. -->
        <div class="scroll">
          <div class="hours">
            <p class="h-label"><span>Rooms in use by hour (8a–9p)</span>{#if Number.isFinite(nowHour)}<span class="mono">{parts.lead === 'Now' ? 'Now' : 'At'}: {hourWord(nowHour)}</span>{/if}</p>
            {#if hours.length}
              <div class="bars" aria-hidden="true">
                {#each hours as x (x.h)}
                  <span class="bar-h" class:now={x.h === nowHour} style="--l:{heat.total_rooms ? x.n / heat.total_rooms : 0}" title="{hourWord(x.h)}: {x.n} of {heat.total_rooms} rooms in use"></span>
                {/each}
              </div>
              <details class="counts">
                <summary>Hourly counts</summary>
                <ul>{#each hours as x (x.h)}<li><span class="mono">{hourWord(x.h)}</span> {x.n} of {heat.total_rooms} in use</li>{/each}</ul>
              </details>
            {:else}
              <p class="faint h-wait">{app.data.busy ? 'Loading the day…' : 'Hourly use unavailable.'}</p>
            {/if}
          </div>
          {#if open.length}
            <ul class="b-rooms">
              {#each open.slice(0, 6) as r (r.room)}
                {@const s = roomStatus(r, app.soon)}
                <li><button type="button" class="b-room" onclick={() => openRoom(r.building, r.room)} aria-label="Room {r.room}, {s.text}. Open schedule.">
                  <span class="mono num-room">{r.room}</span>
                  <span class="meta">{floorWord(panelFloor(r))}{r.capacity ? ` · Cap ${r.capacity}` : ''}</span>
                  <span class="until {s.kind}">{s.kind === 'free' && r.minutes_until_next === null ? 'Until close' : s.short}</span>
                </button></li>
              {/each}
            </ul>
          {:else}
            <p class="muted none">{app.roster ? 'No rooms here are free for this time.' : 'Loading rooms…'}</p>
          {/if}
        </div>
        <div class="b-foot">
          <button type="button" class="btn primary cta" onclick={() => openBuilding(code)} data-focus-key="map-all:{code}">
            {open.length ? `All ${open.length} open ${open.length === 1 ? 'room' : 'rooms'} in ${code}` : `All rooms in ${code}`}
          </button>
        </div>
      </section>
    {:else}
      <section class="buildings" aria-label="Building list" in:fly={{ x: -28, duration: motion(260), easing: cubicOut }}>
        {@render tightNote()}
        <header class="l-head">
          <h2 tabindex="-1">Buildings</h2>
          <span class="totals muted"><strong class="num">{app.shown ? totals.free : '–'}</strong> of {app.shown ? totals.all : '–'} rooms free</span>
        </header>
        <div class="controls">
          <div class="segmented" role="group" aria-label="Sort buildings">
            <button type="button" aria-pressed={app.buildingSort === 'free'} onclick={() => sortBy('free')}>Most free</button>
            <button type="button" aria-pressed={app.buildingSort === 'distance'} onclick={() => sortBy('distance')}>Nearest</button>
          </div>
          <label class="check"><input type="checkbox" checked={app.hideFull} onchange={toggleFull} data-focus-key="hide-full" />Hide full</label>
        </div>
        {#if geoNote}<p class="geo muted">{geoNote}</p>{/if}
        <div class="scroll">
          <button type="button" class="finder" onclick={() => (app.finderOpen = true)} data-focus-key="finder">
            <span class="finder-icon"><Icon name="search" size={18} /></span>
            <span class="f-main"><span class="f-title">Find a free room</span><span class="f-sub">Best matches for this time, by how long they stay free</span></span>
            <Icon name="chevron" size={18} />
          </button>
          <div id="buildings-list">
            {#if !app.shown}
              <p class="muted none">{app.data.phase === 'loading' ? 'Loading buildings…' : 'Buildings will appear once the schedule loads.'}</p>
            {:else if !list.length}
              <p class="muted none">No building has a free room at this time.</p>
            {:else}
              <ul class="b-list">
                {#each list as b (b.building)}
                  {@const band = buildingBand(b)}
                  {@const d = distance(b)}
                  <li><button type="button" class="b-row" data-focus-key="building:{b.building}" onclick={() => openBuilding(b.building)}
                    aria-label="{b.building_metadata?.name || b.building}, {freeCount(b)} of {b.total_rooms} rooms free{d !== null ? `, ${formatDistance(d)}` : ''}">
                    <span class="code mono">{b.building}</span>
                    <span class="name">{b.building_metadata?.name || b.building}{#if d !== null}<span class="faint">{' · '}{formatDistance(d)}</span>{/if}
                      <span class="meter" aria-hidden="true"><span class={band.kind} style="width:{b.total_rooms ? (freeCount(b) / b.total_rooms) * 100 : 0}%"></span></span></span>
                    <span class="count"><span class="mono n">{freeCount(b)}</span><span class="faint of">of {b.total_rooms}</span></span>
                  </button></li>
                {/each}
              </ul>
            {/if}
          </div>
        </div>
      </section>
    {/if}
  </div>
</div>

<style>
  /* The map fills the content area; everything else floats on it. */
  .map-wrap {
    position: relative; isolation: isolate; overflow: hidden;
    height: calc(100dvh - var(--topbar-h) - var(--tabbar-h) - env(safe-area-inset-top) - env(safe-area-inset-bottom));
    min-height: 460px;
  }
  /* A phone on its side: the view must fit between the top bar and the tabs, or the
     sheet would start behind the tabs (the map takes the swipes that would scroll). */
  @media (orientation: landscape) and (max-height: 520px) { .map-wrap { min-height: 0; } }
  .card { background: var(--surface); border: 1px solid var(--line); border-radius: 14px; box-shadow: var(--shadow); }
  /* Above Leaflet's controls (z-index 1000). */
  .float { position: absolute; z-index: 1001; display: flex; flex-wrap: wrap; align-items: flex-start; gap: 8px; pointer-events: none; }
  .float > * { pointer-events: auto; }
  .float > .note { flex-basis: 100%; }
  /* Desktop: beside the bar while they fit, on a row of their own when not. */
  .modes { margin-left: auto; padding: 4px; }
  .mode-buttons { display: flex; gap: 2px; }
  .modes.inline { position: static; padding: 0; margin-left: auto; }
  .modes.inline button { min-height: 30px; padding: 0 8px; font-size: 12px; }
  .modes button {
    min-height: 34px; padding: 0 11px; border: 0; border-radius: 9px; background: transparent;
    color: var(--text-2); font-size: 13px; font-weight: 600; transition: background-color 0.15s, color 0.15s;
  }
  .modes button:hover { background: var(--surface-2); color: var(--text); }
  .modes button[aria-pressed='true'] { background: var(--ink); color: var(--on-ink); }
  @media (prefers-color-scheme: dark) { .modes button[aria-pressed='true'] { background: var(--text); color: var(--bg); } }
  .top { top: 10px; left: 10px; right: 10px; }

  .bar { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 6px; max-width: 100%; padding: 5px 6px; }
  .rule { width: 1px; height: 20px; background: var(--line); }
  .spans { display: flex; gap: 2px; }
  .spans button {
    min-height: 34px; padding: 0 11px; border: 0; border-radius: 9px; background: transparent;
    color: var(--text-2); font-size: 13px; font-weight: 600; white-space: nowrap;
  }
  .spans button:hover { background: var(--surface-2); color: var(--text); }
  .spans button[aria-pressed='true'] { background: var(--ink); color: var(--on-ink); }
  @media (prefers-color-scheme: dark) { .spans button[aria-pressed='true'] { background: var(--text); color: var(--bg); } }
  .note { display: flex; align-items: center; gap: 10px; margin: 0; padding: 8px 12px; font-size: 13px; }
  .map-status { background: var(--soon-soft); }
  .map-status p { margin: 0; flex: 1; }

  /* The panel: a sheet on phones, a column on desktop. */
  .panel {
    position: absolute; z-index: 1002; left: 0; right: 0; bottom: 0; height: var(--sheet-h, 52%);
    display: flex; flex-direction: column; overflow: hidden;
    border-radius: 18px 18px 0 0; border-bottom: 0; transition: height 0.32s cubic-bezier(0.2, 0.8, 0.2, 1);
  }
  .collapsed .panel { height: 44px; }
  /* Zoom buttons and credits sit above the sheet, never under it. */
  .map-wrap :global(.maplibregl-ctrl-bottom-left), .map-wrap :global(.maplibregl-ctrl-bottom-right) { bottom: var(--sheet-h, 52%); transition: bottom 0.32s cubic-bezier(0.2, 0.8, 0.2, 1); }
  /* Credits wrap rather than run under the zoom buttons on narrow screens. */
  .map-wrap :global(.maplibregl-ctrl-bottom-right .maplibregl-ctrl-attrib) { max-width: calc(100vw - 64px); }
  .collapsed :global(.maplibregl-ctrl-bottom-left), .collapsed :global(.maplibregl-ctrl-bottom-right) { bottom: 44px; }
  /* Cramped: the open sheet leaves no room for the zoom buttons, the map stays.
     Covered: no map to speak of, so imagery, pills and credits wait together for
     the sheet to fold; imagery is never on screen without its credits. */
  .cramped:not(.collapsed) :global(.maplibregl-ctrl-bottom-left),
  .covered:not(.collapsed) :global(.maplibregl-ctrl-bottom-right), .covered:not(.collapsed) :global(.maplibregl-canvas-container) { visibility: hidden; }
  .covered:not(.collapsed) { background: var(--surface-2); }
  /* Handle in the middle column, the style switch in the right one: separate hit areas. */
  .sheet-top { display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; flex: none; min-height: 30px; padding: 4px 10px 0; }
  .handle { grid-column: 2; display: grid; place-items: center; width: 52px; height: 28px; border: 0; background: transparent; padding: 0; }
  .sheet-top .modes.inline { grid-column: 3; justify-self: end; }
  .sheet-note { padding: 6px 10px 0; }
  .sheet-note .note { box-shadow: none; }
  .grip { width: 38px; height: 5px; border-radius: 3px; background: var(--line-strong); }
  .collapsed .panel > section { visibility: hidden; }
  .panel > section { display: flex; flex-direction: column; flex: 1; min-height: 0; }
  .scroll { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; }
  /* Short sheets: header, controls and list scroll as one. */
  /* The section scrolls, not the panel: a scrolling panel over the map's canvas
     left part of the map undrawn in Chrome. The handle row stays above it. */
  .tight .panel > section { overflow-y: auto; overscroll-behavior: contain; }
  .tight .panel .scroll { flex: none; min-height: auto; overflow: visible; }
  .pin-foot .b-foot { position: sticky; bottom: 0; z-index: 1; background: var(--surface); }
  .pin-foot .panel > .building { scroll-padding-bottom: 72px; }

  .l-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; padding: 2px 16px 8px; }
  .l-head h2 { font-size: 19px; font-weight: 800; letter-spacing: -0.02em; }
  .totals { font-size: 13px; white-space: nowrap; }
  .totals strong { color: var(--text); font-weight: 800; }
  .controls { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; padding: 0 16px 10px; border-bottom: 1px solid var(--line); }
  .check { min-height: 40px; font-size: 14px; }
  .check input { width: 18px; height: 18px; }
  .geo { margin: 8px 16px 0; font-size: 13px; }
  .finder {
    display: flex; align-items: center; gap: 12px; width: calc(100% - 20px); margin: 10px 10px 4px; padding: 10px 12px;
    border: 1px solid var(--line); border-radius: 12px; background: var(--surface); text-align: left; color: var(--text-2);
  }
  .finder:hover { background: var(--surface-2); }
  .finder-icon { display: grid; place-items: center; flex: none; width: 34px; height: 34px; border-radius: 50%; background: var(--brand); color: var(--on-brand); }
  .f-main { flex: 1; min-width: 0; display: grid; }
  .f-title { font-weight: 700; color: var(--text); }
  .f-sub { font-size: 12px; }
  .b-list { list-style: none; margin: 0; padding: 0 0 8px; }
  .b-list li + li .b-row { border-top: 1px solid var(--line); }
  .b-row {
    display: flex; align-items: center; gap: 12px; width: 100%; min-height: 58px; padding: 10px 16px;
    border: 0; background: transparent; text-align: left;
  }
  .b-row:hover { background: var(--surface-2); }
  .code { flex: none; width: 3.6em; font-size: 14px; font-weight: 700; overflow-wrap: anywhere; }
  .name { flex: 1; min-width: 0; font-size: 14px; font-weight: 600; overflow-wrap: anywhere; }
  .meter { display: block; height: 4px; margin-top: 6px; border-radius: 2px; background: var(--surface-2); overflow: hidden; }
  .meter span { display: block; height: 100%; border-radius: 2px; background: var(--free-dot); }
  .meter .soon { background: var(--soon-dot); }
  .meter .busy { background: var(--busy-dot); }
  .count { flex: none; display: grid; justify-items: end; }
  .n { font-size: 16px; font-weight: 700; }
  .of { font-size: 12px; }

  .b-head { display: flex; align-items: flex-start; gap: 4px; padding: 0 16px 0 6px; }
  .back { flex: none; width: 40px; height: 40px; }
  .b-ident { flex: 1; min-width: 0; padding-top: 6px; }
  .b-ident h2 { font-size: 19px; font-weight: 800; letter-spacing: -0.02em; overflow-wrap: anywhere; outline: none; }
  .b-ident p { margin: 2px 0 0; font-size: 13px; }
  .open { flex: none; padding-top: 9px; font-size: 13px; font-weight: 700; }
  .hours { padding: 12px 16px; border-bottom: 1px solid var(--line); }
  .h-label { display: flex; justify-content: space-between; gap: 8px; margin: 0 0 8px; font-size: 12px; color: var(--text-2); }
  .bars { display: flex; align-items: flex-end; gap: 4px; height: 30px; }
  /* Solid fills: height carries the value, and every bar keeps 3:1 against the card. */
  .bar-h { flex: 1; height: calc(6px + var(--l) * 24px); border-radius: 2px; background: var(--text-3); }
  .bar-h.now { background: var(--accent-text); }
  .h-wait { margin: 0; font-size: 13px; min-height: 30px; }
  .counts { margin-top: 8px; font-size: 12px; color: var(--text-2); }
  .counts summary { cursor: pointer; width: max-content; min-height: 24px; color: var(--text-2); }
  .counts ul { display: grid; grid-template-columns: repeat(auto-fill, minmax(92px, 1fr)); gap: 2px 10px; margin: 6px 0 0; padding: 0; list-style: none; }
  .b-rooms { list-style: none; margin: 0; padding: 0; }
  .b-rooms li + li { border-top: 1px solid var(--line); }
  .b-room {
    display: flex; align-items: baseline; gap: 10px; width: 100%; min-height: 44px; padding: 10px 16px;
    border: 0; background: transparent; text-align: left;
  }
  .b-room:hover { background: var(--surface-2); }
  .num-room { font-size: 15px; font-weight: 700; min-width: 3.2em; }
  .meta { flex: 1; min-width: 0; font-size: 13px; color: var(--text-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .until { flex: none; font-size: 13px; color: var(--text-2); }
  .until.soon { color: var(--soon); }
  .none { margin: 0; padding: 14px 16px; font-size: 14px; }
  .b-foot { flex: none; padding: 10px 12px 12px; border-top: 1px solid var(--line); }
  .cta { width: 100%; min-height: 42px; border-radius: 10px; background: var(--cta); border-color: var(--cta); color: var(--on-cta); font-size: 14px; }

  @media (max-width: 899px) {
    /* Phones: text sized for reading at arm's length. */
    .l-head h2, .b-ident h2 { font-size: 21px; }
    .totals { font-size: 14px; }
    .b-row { min-height: 64px; gap: 14px; }
    .code { font-size: 15px; }
    .name { font-size: 16px; }
    .n { font-size: 18px; }
    .of { font-size: 13px; }
    .f-title { font-size: 16px; }
    .f-sub { font-size: 13px; }
    .check { font-size: 15px; }
    .num-room { font-size: 16px; }
    .meta, .until { font-size: 14px; }
    .spans button { font-size: 14px; min-height: 36px; }
    .modes.inline button { min-height: 32px; padding: 0 10px; font-size: 13px; }
    /* The bar stops above the sheet; long notices on a short screen scroll in it. */
    .top { max-height: calc(100% - var(--sheet-h, 52%) - 20px); overflow-y: auto; overscroll-behavior: contain; }
    .collapsed .top { max-height: calc(100% - 136px); } /* clear of the zoom buttons above the folded sheet */
    .rule { display: none; }
    .bar { padding-left: 6px; flex: 1 1 auto; }
  }
  @media (min-width: 900px) {
    .map-wrap { height: 100dvh; }
    .top { top: 16px; left: 376px; right: 16px; }
    .bar { flex: 0 1 auto; min-width: 0; }
    .stacked .top { left: 16px; max-height: calc(100% - 200px); overflow-y: auto; overscroll-behavior: contain; } /* the panel below keeps room */
    .stacked .panel { top: var(--stack-top, 84px); max-height: calc(100% - var(--stack-top, 84px) - 16px); }
    .panel { left: 16px; right: auto; top: 16px; bottom: auto; width: 344px; height: auto; max-height: calc(100% - 32px); border-radius: 14px; border-bottom: 1px solid var(--line); }
    .sheet-top { display: none; }
    .collapsed .panel { height: auto; }
    .collapsed .panel > section { visibility: visible; }
    .l-head, .b-head { padding-top: 12px; }
    .map-wrap :global(.maplibregl-ctrl-bottom-left), .map-wrap :global(.maplibregl-ctrl-bottom-right),
    .collapsed :global(.maplibregl-ctrl-bottom-left), .collapsed :global(.maplibregl-ctrl-bottom-right) { bottom: 0; }
    .map-wrap :global(.maplibregl-ctrl-bottom-left) { left: 368px; }
  }
</style>
