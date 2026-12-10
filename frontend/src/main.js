import './app.css';
import { mount } from 'svelte';
import { mountAnnouncer } from './lib/announce.js';
import { start } from './lib/app.svelte.js';
import App from './components/App.svelte';

mountAnnouncer();
const target = document.getElementById('app');
target.replaceChildren();
mount(App, { target });
start();

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}
