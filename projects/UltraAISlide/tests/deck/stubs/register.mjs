import * as modules from 'node:module';
import { resolve } from './resolve.mjs';

if (typeof modules.registerHooks === 'function') {
  modules.registerHooks({ resolve });
} else {
  modules.register('./resolve.mjs', import.meta.url);
}
