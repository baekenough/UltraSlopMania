import * as mod from 'node:module';
import { resolve } from './resolve.mjs';

if (mod.registerHooks) mod.registerHooks({ resolve });
else mod.register('./resolve.mjs', import.meta.url);
