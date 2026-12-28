import { mount } from 'svelte';
import './app.css';
import App from './App.svelte';
import { start } from './lib/store.svelte.js';
import './lib/copy-code.js';

start().then(() => mount(App, { target: document.getElementById('app') }));
