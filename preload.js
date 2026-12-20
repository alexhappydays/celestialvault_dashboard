'use strict';
// The window's only door to the app: a fixed list of channels, and events from the engine.
const { contextBridge, ipcRenderer } = require('electron');

const ALLOWED = new Set([
  'app:state', 'dash:get', 'orders:list', 'orders:export',
  'products:table', 'products:create', 'products:assign', 'products:unassign', 'products:update',
  'settings:set', 'secret:set', 'connect:test', 'ebay:login', 'tiktok:login', 'tiktok:import', 'sync:now', 'alerts:test', 'platform:disconnect', 'open:url',
]);

contextBridge.exposeInMainWorld('cv', {
  invoke: (ch, arg) => (ALLOWED.has(ch) ? ipcRenderer.invoke(ch, arg) : Promise.reject(new Error(`channel ${ch} is not allowed`))),
  on: (fn) => { const h = (_e, msg) => fn(msg); ipcRenderer.on('evt', h); return () => ipcRenderer.removeListener('evt', h); },
});
