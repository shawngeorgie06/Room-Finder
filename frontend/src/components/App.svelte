<script>
  import { app, setView } from '../lib/app.svelte.js';
  import { overlayOpen } from '../lib/overlays.js';
  import Icon from './Icon.svelte';
  import Search from './Search.svelte';
  import Sheet from './Sheet.svelte';
  import HomeView from './HomeView.svelte';
  import RoomsView from './RoomsView.svelte';
  import MapView from './MapView.svelte';
  import SettingsView from './SettingsView.svelte';
  import RoomSheet from './RoomSheet.svelte';
  import BuildingPanel from './BuildingPanel.svelte';
  import FilterSheet from './FilterSheet.svelte';
  import FinderSheet from './FinderSheet.svelte';
  import CookieBanner from './CookieBanner.svelte';

  const tabs = [
    { view: 'dashboard', label: 'Buildings', icon: 'buildings' },
    { view: 'rooms', label: 'Rooms', icon: 'rooms' },
    { view: 'map', label: 'Map', icon: 'map' },
    { view: 'settings', label: 'Settings', icon: 'settings' },
  ];
  const title = $derived(tabs.find(t => t.view === app.view)?.label || 'Room Finder');
  let desktopSearch = $state();

  function onKey(event) {
    if (event.key !== '/' || overlayOpen()) return;
    const tag = document.activeElement?.tagName;
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) return;
    event.preventDefault();
    if (matchMedia('(min-width: 900px)').matches) desktopSearch?.focus();
    else app.searchOpen = true;
  }
</script>

<svelte:window onkeydown={onKey} />

<a class="skip-link" href="#content">Skip to content</a>

<header class="topbar">
  <span class="topbar-title" aria-hidden="true"><span class="mark"></span>{title}</span>
  <button class="icon-btn" type="button" aria-label="Search rooms and buildings" onclick={() => (app.searchOpen = true)}>
    <Icon name="search" size={22} />
  </button>
</header>

<aside class="sidebar">
  <div class="brand">
    <span class="mark big" aria-hidden="true"></span>
    <span class="brand-text"><span class="brand-name">Room Finder</span>
    <span class="brand-sub">Open classrooms at NJIT</span></span>
  </div>
  <Search bind:this={desktopSearch} mode="inline" />
  <nav aria-label="Primary">
    <ul class="side-nav">
      {#each tabs as tab (tab.view)}
        <li>
          <button type="button" class="side-link" aria-current={app.view === tab.view ? 'page' : undefined} onclick={() => setView(tab.view)}>
            <Icon name={tab.icon} />{tab.label}
          </button>
        </li>
      {/each}
    </ul>
  </nav>
  <div class="side-foot">
    <a href="/privacy">Privacy</a>
    <a href="/terms">Terms</a>
    <button type="button" class="linklike" onclick={() => (app.cookieOpen = true)}>Cookies</button>
  </div>
</aside>

<main id="content" tabindex="-1" class:full={app.view === 'map'}>
  {#if app.view === 'rooms'}<RoomsView />
  {:else if app.view === 'map'}<MapView />
  {:else if app.view === 'settings'}<SettingsView />
  {:else}<HomeView />{/if}
</main>

<nav class="tabbar" aria-label="Primary">
  {#each tabs as tab (tab.view)}
    <button type="button" aria-current={app.view === tab.view ? 'page' : undefined} onclick={() => setView(tab.view)}>
      <span class="tab-icon"><Icon name={tab.icon} size={22} /></span><span>{tab.label}</span>
    </button>
  {/each}
</nav>

{#if app.finderOpen}<FinderSheet />{/if}
{#if app.building}<BuildingPanel />{/if}
{#if app.room}<RoomSheet />{/if}
{#if app.filtersOpen}<FilterSheet />{/if}
{#if app.searchOpen}
  <Sheet kind="full" label="Search rooms and buildings" onclose={() => (app.searchOpen = false)} initial="input">
    <Search mode="overlay" onclose={() => (app.searchOpen = false)} />
  </Sheet>
{/if}
<CookieBanner />

<style>
  :global(#app) { min-height: 100dvh; }
  .topbar {
    position: sticky; top: 0; z-index: 20; display: flex; align-items: center; justify-content: space-between;
    height: calc(var(--topbar-h) + env(safe-area-inset-top)); padding: env(safe-area-inset-top) 6px 0 16px;
    background: color-mix(in srgb, var(--bg) 92%, transparent); backdrop-filter: blur(12px);
    border-bottom: 1px solid var(--line);
  }
  .topbar-title { display: inline-flex; align-items: center; gap: 10px; font-size: 20px; font-weight: 800; letter-spacing: -0.02em; }
  /* The mark: a door, ajar. */
  .mark {
    position: relative; flex: none; width: 14px; height: 20px; border-radius: 2px 2px 0 0; background: var(--brand);
    clip-path: polygon(0 0, 100% 12%, 100% 100%, 0 100%);
  }
  .mark::after { content: ''; position: absolute; right: 3px; top: 55%; width: 2px; height: 2px; border-radius: 50%; background: #fff; }
  .mark.big { width: 22px; height: 30px; }
  .mark.big::after { width: 3px; height: 3px; right: 5px; }
  main { display: block; padding: 12px 16px calc(var(--tabbar-h) + env(safe-area-inset-bottom) + 24px); outline: none; }
  .tabbar {
    position: fixed; left: 0; right: 0; bottom: 0; z-index: 20; display: flex;
    height: calc(var(--tabbar-h) + env(safe-area-inset-bottom)); padding-bottom: env(safe-area-inset-bottom);
    background: color-mix(in srgb, var(--surface) 94%, transparent); backdrop-filter: blur(12px);
    border-top: 1px solid var(--line);
  }
  .tabbar button {
    flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px;
    border: 0; background: transparent; color: var(--text-2); font-size: 11px; font-weight: 700; letter-spacing: 0.01em;
  }
  .tab-icon { display: grid; place-items: center; width: 52px; height: 30px; border-radius: 999px; transition: background-color 0.2s; }
  .tabbar button[aria-current='page'] { color: var(--text); }
  .tabbar button[aria-current='page'] .tab-icon { background: var(--surface-2); color: var(--brand); }
  main.full { padding: 0 0 calc(var(--tabbar-h) + env(safe-area-inset-bottom)); }
  .sidebar { display: none; }
  @media (min-width: 900px) {
    .topbar, .tabbar { display: none; }
    .sidebar {
      position: fixed; inset: 0 auto 0 0; width: var(--sidebar-w); display: flex; flex-direction: column; gap: 16px;
      padding: 20px 14px; border-right: 1px solid var(--line); background: var(--surface);
    }
    main { margin-left: var(--sidebar-w); padding: 28px 40px 48px; max-width: calc(var(--sidebar-w) + 880px); }
    main.full { padding: 0; max-width: none; }
  }
  .brand { display: flex; align-items: center; gap: 12px; padding: 4px 6px 6px; }
  .brand-text { display: grid; }
  .brand-name { font-weight: 800; font-size: 19px; letter-spacing: -0.02em; line-height: 1.15; }
  .brand-sub { font-size: 13px; color: var(--text-2); }
  .side-nav { list-style: none; margin: 0; padding: 0; display: grid; gap: 2px; }
  .side-link {
    display: flex; align-items: center; gap: 10px; width: 100%; min-height: 40px; padding: 0 10px;
    border: 0; border-radius: 8px; background: transparent; color: var(--text-2); font-size: 15px; text-align: left;
  }
  .side-link:hover { background: var(--surface-2); color: var(--text); }
  .side-link[aria-current='page'] { background: var(--surface-2); color: var(--text); font-weight: 700; box-shadow: inset 3px 0 0 var(--brand); }
  .side-foot { margin-top: auto; display: flex; gap: 14px; padding: 0 6px; font-size: 13px; }
  .side-foot a, .linklike { color: var(--text-2); }
  .linklike { border: 0; background: none; padding: 0; text-decoration: underline; text-underline-offset: 2px; font-size: 13px; }
</style>
