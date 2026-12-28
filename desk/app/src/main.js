import { mount } from 'svelte';
import './app.css';
import App from './App.svelte';
import { start } from './lib/store.svelte.js';
import './lib/copy-code.js';

// The page shows one desk (its address is /app/<slug>); every call to the app's JSON names that desk, so
// a second tab on another desk never mixes the two.
const deskId = document.querySelector('meta[name=desk]')?.content;
if (deskId) {
  const plain = window.fetch.bind(window);
  window.fetch = (input, init = {}) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.pathname : input.url;
    if (!String(url).replace(location.origin, '').startsWith('/app/api/')) return plain(input, init);
    const headers = new Headers(init.headers ?? (input instanceof Request ? input.headers : undefined));
    headers.set('x-desk', deskId);
    return plain(input, { ...init, headers });
  };
}

start().then(() => mount(App, { target: document.getElementById('app') }));
