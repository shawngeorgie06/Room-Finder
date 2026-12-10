<script>
  // A modal surface registered with the overlay stack. kind:
  //   sheet  bottom sheet on phones, centred dialog on desktop
  //   side   bottom sheet on phones, right-hand panel on desktop
  //   full   full screen on phones (search)
  import { onMount } from 'svelte';
  import { openOverlay, closeOverlay } from '../lib/overlays.js';
  let { label, labelledby, kind = 'sheet', onclose, initial = '', id, children, wide = false } = $props();
  let panel;
  onMount(() => {
    openOverlay(panel, () => onclose(), initial);
    return () => closeOverlay(panel);
  });
</script>

<div class="overlay {kind}" {id}>
  <div class="scrim" data-overlay-scrim aria-hidden="true" onclick={() => onclose()}></div>
  <div bind:this={panel} class="panel" class:wide role="dialog" aria-modal="true" aria-hidden="false"
    aria-label={label} aria-labelledby={labelledby}>
    {#if kind !== 'full'}<div class="grab" aria-hidden="true"></div>{/if}
    {@render children()}
  </div>
</div>

<style>
  .overlay { position: fixed; inset: 0; z-index: 2000; display: flex; align-items: flex-end; justify-content: center; }
  .scrim { position: absolute; inset: 0; background: var(--scrim); animation: fade 0.16s ease-out; }
  .panel {
    position: relative; width: 100%; max-height: 92dvh; display: flex; flex-direction: column;
    background: var(--surface); color: var(--text); border-radius: 16px 16px 0 0; box-shadow: var(--shadow);
    padding-bottom: env(safe-area-inset-bottom); animation: rise 0.2s cubic-bezier(0.2, 0, 0, 1);
    outline: none;
  }
  .grab { width: 36px; height: 4px; border-radius: 2px; background: var(--line-strong); margin: 8px auto 0; flex: none; }
  .full .panel { max-height: none; height: 100dvh; border-radius: 0; }
  .full { align-items: stretch; }
  @media (min-width: 900px) {
    .grab { display: none; }
    .sheet { align-items: center; }
    .sheet .panel { width: min(560px, calc(100vw - 48px)); max-height: min(760px, 88vh); border-radius: 16px; }
    .sheet .panel.wide { width: min(640px, calc(100vw - 48px)); }
    .side { justify-content: flex-end; align-items: stretch; }
    .side .panel { width: 440px; max-height: none; height: 100%; border-radius: 0; animation-name: slide; }
    .full { align-items: flex-start; padding-top: 10vh; }
    .full .panel { width: min(560px, calc(100vw - 48px)); height: auto; max-height: 70vh; border-radius: 16px; }
  }
  @keyframes rise { from { transform: translateY(24px); opacity: 0.6; } }
  @keyframes slide { from { transform: translateX(24px); opacity: 0.6; } }
  @keyframes fade { from { opacity: 0; } }
</style>
