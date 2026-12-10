<script>
  import { onMount } from 'svelte';
  import { app, refreshNow } from '../lib/app.svelte.js';
  import { R } from '../lib/shared.js';
  import { stamp } from '../lib/time.js';
  import { announce } from '../lib/announce.js';
  import Icon from './Icon.svelte';

  const MAX_BYTES = 10 * 1024 * 1024; // the server's limit
  const info = $derived(app.data.confirmed?.info);
  let file = $state(null);
  let password = $state('');
  let message = $state({ kind: '', text: '' });
  let uploading = $state(false);
  let exporting = $state(false);
  let terms = $state([]);
  let term = $state('');
  let termsNote = $state('Loading saved semesters…');
  let dragging = $state(false);
  let picker, passwordInput;
  let termsGeneration = 0;

  function say(kind, text) { message = { kind, text }; announce(text); }

  async function loadTerms() {
    const generation = ++termsGeneration;
    termsNote = 'Loading saved semesters…';
    try {
      const { data } = await R.request('/api/terms', { cache: 'no-store' });
      if (!Array.isArray(data)) throw new Error('Saved semesters are unavailable.');
      const list = data.filter(t => Number.isInteger(t.term) && t.term > 0);
      if (generation !== termsGeneration) return list;
      const previous = term;
      terms = list;
      term = String(list.find(t => String(t.term) === previous)?.term || list.find(t => t.active)?.term || list[0]?.term || '');
      termsNote = list.length ? 'Exports the selected semester in its original file format.' : 'No saved schedule to export yet. Upload one first.';
      return list;
    } catch (error) {
      if (generation === termsGeneration) termsNote = error.message;
      throw error;
    }
  }
  onMount(() => { loadTerms().catch(() => {}); });

  function pick(candidate) {
    if (!candidate) return;
    const lower = candidate.name.toLowerCase();
    if (!lower.endsWith('.csv') && !lower.endsWith('.xlsx')) return say('error', 'Choose a CSV or Excel (.xlsx) file.');
    if (candidate.size > MAX_BYTES) return say('error', `That file is ${(candidate.size / 1048576).toFixed(1)} MB. The limit is 10 MB.`);
    if (candidate.size === 0) return say('error', 'That file is empty.');
    file = candidate;
    message = { kind: '', text: '' };
  }
  function clearFile() { file = null; if (picker) picker.value = ''; message = { kind: '', text: '' }; }

  async function upload() {
    if (!file) return;
    if (!password.trim()) { say('error', 'Enter the upload password first.'); passwordInput?.focus(); return; }
    uploading = true;
    const form = new FormData();
    form.append('file', file);
    form.append('password', password);
    password = '';
    try {
      const { data } = await R.request('/api/upload-schedule', { method: 'POST', body: form, timeoutMs: 120000 });
      clearFile();
      say('success', `Schedule loaded: ${(data.entries || 0).toLocaleString()} classes. Updating rooms…`);
      await refreshNow();
      await loadTerms().catch(() => {});
    } catch (error) {
      const uncertain = ['timeout', 'offline'].includes(error.kind) || [502, 504].includes(error.status) || (error.kind === 'error' && !error.status);
      say('error', uncertain ? 'We couldn\'t confirm the upload, and it may have been applied. Check the current schedule before uploading again.' : error.message);
    } finally { uploading = false; }
  }

  async function exportSchedule() {
    exporting = true;
    const secret = password.trim();
    password = '';
    try {
      const list = await loadTerms();
      const chosen = list.find(t => String(t.term) === term);
      if (!chosen) { say('error', 'No saved schedule to export yet. Upload one first.'); return; }
      if (!secret) { say('error', 'Enter the upload password to export.'); passwordInput?.focus(); return; }
      const { data, filename } = await R.request(`/api/export-schedule?${new URLSearchParams({ term: chosen.term })}`, {
        headers: { Authorization: `Bearer ${secret}` }, responseType: 'blob', cache: 'no-store', timeoutMs: 60000,
      });
      const url = URL.createObjectURL(data);
      const link = document.createElement('a');
      link.href = url; link.download = filename || chosen.filename || 'schedule-download';
      document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      say('success', 'Schedule exported. The password was not saved.');
    } catch (error) { say('error', error.message); }
    finally { exporting = false; }
  }

  function drop(event) {
    event.preventDefault();
    dragging = false;
    pick(event.dataTransfer?.files?.[0]);
  }
</script>

<h1 class="page-title">Settings</h1>

<h2 class="group-title">Current schedule</h2>
<dl class="group facts" id="schedule-facts">
  <div><dt>Semester</dt><dd>{info?.semester || 'Unknown'}</dd></div>
  <div><dt>Classes</dt><dd class="num">{info?.entries?.toLocaleString() ?? '–'}</dd></div>
  <div><dt>Rooms</dt><dd class="num">{info?.rooms ?? '–'}</dd></div>
  <div><dt>Buildings</dt><dd class="num">{info?.buildings ?? '–'}</dd></div>
  <div><dt>Imported</dt><dd>{info?.imported_at ? stamp(info.imported_at, 0) : 'Unknown'}</dd></div>
  <div><dt>File</dt><dd class="file">{info?.source_filename || info?.filename || 'Unknown'}</dd></div>
</dl>

<h2 class="group-title">Update the schedule</h2>
<div class="group pad">
  <p class="muted lead">Upload the CSV or Excel file exported from Banner. Rooms update as soon as it's accepted.</p>
  <label class="drop" class:dragging ondragover={event => { event.preventDefault(); dragging = true; }} ondragleave={() => (dragging = false)} ondrop={drop}>
    <Icon name="upload" size={22} />
    <span>{file ? 'Choose a different file' : 'Choose a file or drop it here'}</span>
    <input bind:this={picker} id="schedule-file" type="file" accept=".csv,.xlsx" class="sr-only" onchange={event => pick(event.currentTarget.files?.[0])} />
  </label>
  {#if file}
    <div class="chosen"><span class="name" id="chosen-file">{file.name}</span><span class="faint">{(file.size / 1024).toFixed(1)} KB</span>
      <button type="button" class="icon-btn" aria-label="Remove file" onclick={clearFile}><Icon name="close" size={18} /></button></div>
  {/if}
  <label class="field"><span>Upload password</span>
    <input bind:this={passwordInput} id="upload-password" class="input" type="password" autocomplete="off" bind:value={password} placeholder="Needed to upload or export" />
  </label>
  <button type="button" class="btn primary" id="upload-btn" disabled={!file || uploading} onclick={upload}>{uploading ? 'Uploading…' : 'Upload schedule'}</button>
  {#if message.text}<p class="result {message.kind}" id="upload-status">{message.text}</p>{/if}
</div>

<h2 class="group-title">Export a saved semester</h2>
<div class="group pad">
  <div class="field"><label for="export-term" class="label">Semester</label>
    <select id="export-term" class="input" bind:value={term} disabled={!terms.length}>
      {#each terms as t (t.term)}<option value={String(t.term)}>{t.semester || t.term} ({t.filename || 'saved schedule'})</option>{/each}
    </select>
  </div>
  <p class="muted small" id="export-note">{termsNote}</p>
  <button type="button" class="btn" id="export-btn" disabled={exporting} onclick={exportSchedule}><Icon name="download" size={18} />Export schedule</button>
</div>

<h2 class="group-title">Getting the file from Banner</h2>
<ol class="group pad steps">
  <li>Open the <a href="/bookmarklet" target="_blank" rel="noopener">schedule extractor</a> and drag its bookmarklet to your bookmarks bar.</li>
  <li>Sign in to <a href="https://generalssb-prod.ec.njit.edu/BannerExtensibility/customPage/page/stuRegCrseSched" target="_blank" rel="noopener">Banner course schedule</a>.</li>
  <li>Pick the current term and wait for the page to finish loading.</li>
  <li>Click the bookmarklet. It goes through every subject and downloads one CSV.</li>
  <li>Upload that CSV here.</li>
</ol>

<h2 class="group-title">About</h2>
<div class="group pad about">
  <p>Not an official NJIT service. Rooms are worked out from the class schedule only, so a free room can still be locked or booked.</p>
  <p class="links"><a href="/privacy">Privacy policy</a><a href="/terms">Terms of use</a><button type="button" class="btn quiet small" onclick={() => (app.cookieOpen = true)}>Cookie settings</button></p>
</div>

<style>
  .page-title { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
  @media (min-width: 900px) { .page-title { position: static; width: auto; height: auto; clip: auto; font-size: 26px; font-weight: 650; margin: 4px 4px 0; } }
  .facts { margin: 0; display: grid; }
  .facts div { display: flex; justify-content: space-between; gap: 12px; padding: 12px 14px; }
  .facts div + div { border-top: 1px solid var(--line); }
  dt { color: var(--text-2); }
  dd { margin: 0; text-align: right; min-width: 0; }
  .file { overflow-wrap: anywhere; }
  .pad { display: grid; gap: 12px; padding: 14px; }
  .lead { margin: 0; font-size: 14px; }
  .drop {
    display: flex; align-items: center; justify-content: center; gap: 10px; min-height: 72px; padding: 12px;
    border: 1.5px dashed var(--line-strong); border-radius: var(--radius-sm); color: var(--text-2); cursor: pointer; text-align: center;
  }
  .drop:hover, .drop.dragging { border-color: var(--accent); color: var(--accent-text); background: var(--accent-soft); }
  .drop:focus-within { outline: 2px solid var(--accent); outline-offset: 2px; }
  .chosen { display: flex; align-items: center; gap: 10px; padding: 4px 4px 4px 12px; border-radius: var(--radius-sm); background: var(--surface-2); }
  .chosen .name { flex: 1; min-width: 0; overflow-wrap: anywhere; font-weight: 500; }
  .result { margin: 0; padding: 10px 12px; border-radius: var(--radius-sm); font-size: 14px; overflow-wrap: anywhere; }
  .result.success { background: var(--free-soft); color: var(--free); }
  .result.error { background: var(--busy-soft); color: var(--busy); }
  .small { font-size: 13px; margin: 0; }
  .steps { padding-left: 34px; margin: 0; font-size: 15px; }
  .steps li { padding-left: 4px; }
  .about p { margin: 0; font-size: 14px; }
  .links { display: flex; gap: 16px; align-items: center; flex-wrap: wrap; }
</style>
