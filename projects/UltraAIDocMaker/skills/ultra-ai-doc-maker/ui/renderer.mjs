import * as module from '../deps/rhwp.js';
import { openRhwp } from '../lib/adapters/rhwp.mjs';
import { registerRenderer } from './app.mjs';

// The server exposes the browser build and WASM at two public, local routes.
registerRenderer(wasm => openRhwp({ module, wasm }));
