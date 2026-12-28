import * as module from 'node:module';
import { resolve } from './resolve.mjs';

if (typeof module.registerHooks === 'function') module.registerHooks({ resolve });
else module.register('./resolve.mjs', import.meta.url);
