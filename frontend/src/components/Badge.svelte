<script>
  // A building code on its own colour, like a line marker on a transit map.
  import { buildingColour } from '../lib/palette.js';
  let { code, size = 'sm' } = $props();
</script>

<span class="badge {size}" style="--b:{buildingColour(code)}">{code}</span>

<style>
  .badge {
    display: inline-flex; align-items: center; justify-content: center; flex: none;
    min-width: 4em; max-width: 7em; padding: 0.28em 0.45em 0.18em; border-radius: 0.38em;
    text-align: center; overflow-wrap: anywhere;
    background: var(--b); color: #fff; font-family: var(--mono); font-weight: 700;
    font-size: 12px; line-height: 1.1; letter-spacing: 0.02em;
  }
  .md { font-size: 14px; }
  .lg { font-size: 17px; padding: 0.34em 0.5em 0.24em; }
</style>
