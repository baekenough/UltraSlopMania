import * as modules from 'node:module';

if (modules.registerHooks) modules.registerHooks(await import('./resolve.mjs'));
else modules.register('./resolve.mjs', import.meta.url);
