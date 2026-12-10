<script>
  // First-party analytics consent. Global Privacy Control is honoured by the
  // server already, so those visitors are never asked.
  import { onMount } from 'svelte';
  import { app } from '../lib/app.svelte.js';
  const KEY = 'rf_cookie_consent';
  let error = $state('');
  let saving = $state(false);
  let accept;

  const stored = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
  onMount(() => { if (!navigator.globalPrivacyControl && !stored()) app.cookieOpen = true; });
  $effect(() => { if (app.cookieOpen && accept && document.activeElement === document.body) accept.focus({ preventScroll: true }); });

  async function choose(accepted) {
    error = '';
    saving = true;
    let saved = false;
    try {
      const response = await fetch('/privacy/analytics', { method: 'POST', cache: 'no-store', body: new URLSearchParams({ analytics: accepted ? 'on' : 'off' }) });
      saved = response.ok;
    } catch { /* reported below */ }
    saving = false;
    // A decline only counts once the server has it.
    if (!saved && !accepted) { error = "Couldn't save your choice. Check your connection and try again."; return; }
    try { localStorage.setItem(KEY, accepted ? 'accepted' : 'declined'); } catch { /* private mode */ }
    app.cookieOpen = false;
  }
</script>

<section id="cookie-banner" class="banner" aria-label="Cookie notice" hidden={!app.cookieOpen}>
  <p>We count visits with one first-party cookie. No ads and no third-party trackers. <a href="/privacy">Privacy policy</a></p>
  <div class="actions">
    <button type="button" class="btn" bind:this={accept} disabled={saving} onclick={() => choose(true)}>Accept</button>
    <button type="button" class="btn" disabled={saving} onclick={() => choose(false)}>Decline</button>
  </div>
  {#if error}<p class="error-text" role="alert">{error}</p>{/if}
</section>

<style>
  .banner {
    position: fixed; z-index: 1500; left: 12px; right: 12px; bottom: calc(var(--tabbar-h) + env(safe-area-inset-bottom) + 12px);
    max-width: 520px; margin: 0 auto; padding: 14px 16px; border-radius: var(--radius); background: var(--surface);
    border: 1px solid var(--line); box-shadow: var(--shadow); font-size: 14px;
  }
  .banner p { margin: 0; }
  .actions { display: flex; gap: 8px; margin-top: 10px; }
  .error-text { margin-top: 8px; }
  @media (min-width: 900px) { .banner { left: auto; right: 24px; bottom: 24px; } }
</style>
