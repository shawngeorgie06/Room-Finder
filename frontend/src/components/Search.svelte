<script>
  // Grouped as-you-type search (combobox + listbox). Inline in the desktop
  // sidebar; full screen on phones.
  import { app, openRoom, openBuilding } from '../lib/app.svelte.js';
  import { searchModel, buildingName } from '../lib/search.js';
  import { roomStatus, freeCount } from '../lib/status.js';
  import { announce } from '../lib/announce.js';
  import Icon from './Icon.svelte';

  let { mode = 'inline', onclose = () => {} } = $props();
  const id = $derived(`search-${mode}`);
  let text = $state('');
  let open = $state(false);
  $effect.pre(() => { if (mode === 'overlay') open = true; });
  let active = $state(-1);
  let input;
  let wrap;

  const model = $derived(searchModel(text, app.buildings, app.roster || []));
  const items = $derived.by(() => {
    const out = [];
    if (!model.empty && !model.buildings.length && !model.rooms.length) {
      for (const n of model.nearby) out.push({ ...n, group: 'Did you mean' });
    } else {
      const buildings = model.buildings.map(b => ({ kind: 'building', data: b, group: 'Buildings' }));
      const rooms = model.rooms.map(r => ({ kind: 'room', data: r, group: 'Rooms' }));
      // A query with a number is almost always a room ("CKB 217"): list rooms first.
      out.push(...(/\d/.test(model.query) ? [...rooms, ...buildings] : [...buildings, ...rooms]));
    }
    if (model.findRoom) out.push({ kind: 'find', group: '' });
    return out;
  });
  const keyOf = item => (item ? JSON.stringify([item.kind, item.data?.building, item.data?.room]) : '');
  let activeKey = '';
  // Keep the highlighted item on the same room when results reorder.
  $effect(() => {
    const index = activeKey ? items.findIndex(item => keyOf(item) === activeKey) : -1;
    active = index;
  });
  let lastSpoken = '';
  $effect(() => {
    if (!open) return;
    const spoken = model.empty ? 'Suggestions shown. Type a building or room.' :
      !model.buildings.length && !model.rooms.length ? `No matches for ${model.query}.` :
      `${model.buildings.length} ${model.buildings.length === 1 ? 'building' : 'buildings'}, ${model.rooms.length} ${model.rooms.length === 1 ? 'room' : 'rooms'}.`;
    if (spoken !== lastSpoken) { lastSpoken = spoken; announce(spoken); }
  });

  export function focus() { input?.focus(); }

  function highlight(index) {
    active = index;
    activeKey = keyOf(items[index]);
    document.getElementById(`${id}-opt-${index}`)?.scrollIntoView?.({ block: 'nearest' });
  }
  function choose(item) {
    if (!item) return;
    if (item.kind === 'building') { done(true); openBuilding(item.data.building); }
    else if (item.kind === 'room') { done(true); openRoom(item.data.building, item.data.room); }
    else { done(false); app.finderOpen = true; }
  }
  function done(clear) {
    if (clear) text = '';
    active = -1; activeKey = '';
    if (mode === 'overlay') onclose();
    else { open = false; input?.blur(); }
  }
  function onkeydown(event) {
    if (event.key === 'Escape' && mode === 'inline') { event.preventDefault(); event.stopPropagation(); done(false); return; }
    if (!['ArrowDown', 'ArrowUp', 'Enter', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    open = true;
    const n = items.length;
    if (!n) return;
    if (event.key === 'ArrowDown') highlight((active + 1) % n);
    else if (event.key === 'ArrowUp') highlight((active - 1 + n) % n);
    else if (event.key === 'Home') highlight(0);
    else if (event.key === 'End') highlight(n - 1);
    else choose(items[active] || items[0]);
  }
  function onfocusout(event) {
    if (mode === 'inline' && !wrap.contains(event.relatedTarget)) open = false;
  }
</script>

<div class="search {mode}" bind:this={wrap} onfocusout={onfocusout}>
  <div class="field-wrap">
    <span class="icon"><Icon name="search" size={18} /></span>
    <input bind:this={input} id="{id}-input" class="input" type="text" inputmode="search" role="combobox" autocomplete="off" spellcheck="false"
      aria-label="Search rooms and buildings" aria-autocomplete="list" aria-expanded={open} aria-controls="{id}-list"
      aria-activedescendant={open && active >= 0 ? `${id}-opt-${active}` : undefined} aria-keyshortcuts="/"
      placeholder="Search rooms and buildings" bind:value={text} onfocus={() => (open = true)} oninput={() => { open = true; activeKey = ''; }} {onkeydown} />
    {#if mode === 'inline'}<kbd class="hint" aria-hidden="true">/</kbd>{/if}
    {#if mode === 'overlay'}<button type="button" class="btn quiet" onclick={onclose}>Cancel</button>{/if}
  </div>
  {#if open}
    <div class="results" id="{id}-list" role="listbox" aria-label="Search suggestions">
      {#if model.empty}<p class="hint-line faint" role="presentation">Type a building code, name or room number.</p>{/if}
      {#if !model.empty && !model.buildings.length && !model.rooms.length}
        <p class="hint-line" role="presentation"><strong>No matches for “{model.query}”.</strong></p>
      {/if}
      {#each items as item, i (keyOf(item))}
        {#if item.group && item.group !== items[i - 1]?.group}<p class="group-label" role="presentation">{item.group}</p>{/if}
        <!-- Options are reached from the combobox with the arrow keys (aria-activedescendant). -->
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <div id="{id}-opt-{i}" role="option" aria-selected={i === active} class="option" class:active={i === active} tabindex="-1"
          onmousedown={event => event.preventDefault()} onclick={() => choose(item)} onmouseenter={() => highlight(i)}>
          {#if item.kind === 'building'}
            <span class="main"><span class="title">{item.data.building}</span> <span class="sub">{buildingName(item.data)}</span></span>
            <span class="muted small">{freeCount(item.data)} free</span>
          {:else if item.kind === 'room'}
            {@const s = roomStatus(item.data, app.soon)}
            <span class="main"><span class="title">{item.data.building} {item.data.room}</span></span>
            <span class="status {s.kind}">{s.text}</span>
          {:else}
            <span class="main find"><Icon name="search" size={16} />Find a free room</span>
          {/if}
        </div>
      {/each}
    </div>
  {/if}
</div>

<style>
  .search { position: relative; }
  .field-wrap { position: relative; display: flex; align-items: center; gap: 6px; }
  .icon { position: absolute; left: 10px; top: 50%; transform: translateY(-50%); color: var(--text-3); display: flex; pointer-events: none; }
  .input { padding-left: 34px; padding-right: 30px; }
  .hint { position: absolute; right: 8px; top: 50%; transform: translateY(-50%); font: 12px var(--font); color: var(--text-3); border: 1px solid var(--line-strong); border-radius: 4px; padding: 0 5px; }
  .inline .results {
    position: absolute; z-index: 60; top: calc(100% + 6px); left: 0; width: 360px; max-height: min(70vh, 480px); overflow-y: auto;
    background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius); box-shadow: var(--shadow); padding: 4px 0;
  }
  .overlay { display: flex; flex-direction: column; height: 100%; padding: 12px 12px 0; }
  .overlay .results { flex: 1; overflow-y: auto; margin-top: 8px; padding-bottom: 16px; }
  .group-label { margin: 10px 14px 4px; font-size: 12px; font-weight: 600; color: var(--text-3); }
  .hint-line { margin: 10px 14px 4px; font-size: 14px; }
  .option { display: flex; align-items: center; justify-content: space-between; gap: 10px; min-height: 48px; padding: 8px 14px; cursor: pointer; }
  .option.active { background: var(--accent-soft); }
  .option .main { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .option .title { font-weight: 600; }
  .option .sub { color: var(--text-2); font-size: 14px; }
  .small { font-size: 13px; }
  .find { display: flex; align-items: center; gap: 8px; color: var(--accent-text); font-weight: 600; }
</style>
