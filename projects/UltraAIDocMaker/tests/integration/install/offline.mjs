// Preload in the CLI, the setup probe and the isolated HWP converter.
// The last two discard NODE_OPTIONS, so inject --import into their argv.
import child from 'node:child_process';
import dgram from 'node:dgram';
import dns from 'node:dns';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import module, { syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
import tls from 'node:tls';
import { fileURLToPath } from 'node:url';

const trace = new URL(import.meta.url).searchParams.get('trace');
const note = value => fs.appendFileSync(trace, value + '\n');
function denied() {
  note('blocked');
  throw new Error('Offline test');
}
net.Server.prototype.listen = net.Socket.prototype.connect = tls.connect = dgram.createSocket = globalThis.fetch = denied;
for (const api of [dns, dns.promises]) {
  for (const key of Object.keys(api)) if (/^(?:lookup|resolve|reverse)/.test(key)) api[key] = denied;
}
for (const key of ['spawn', 'spawnSync']) {
  const spawn = child[key];
  child[key] = (file, args, options) => {
    if (file !== process.execPath || options.shell) return denied();
    return spawn(file, ['--import', import.meta.url, ...args], options);
  };
}
for (const key of ['exec', 'execSync', 'execFile', 'execFileSync', 'fork']) child[key] = denied;
note(process.argv[1].split(/[\\/]/).at(-1));

const seen = new Set();
function record(file) {
  if (file instanceof URL) file = fileURLToPath(file);
  if (typeof file !== 'string') return;
  const path = file.replaceAll('\\', '/').normalize('NFC').split('/node_modules/');
  if (path.length < 2) return;
  const name = 'node_modules/' + path.slice(1).join('/node_modules/');
  if (!seen.has(name)) note(name);
  seen.add(name);
}

for (const [api, key] of [[fs, 'readFileSync'], [fs, 'readFile'], [fsp, 'readFile'], [fsp, 'open']]) {
  const read = api[key];
  api[key] = (file, ...args) => {
    // The full install also inventories package.json for every locked package.
    if (!String(file).endsWith('package.json')) record(file);
    return read(file, ...args);
  };
}
syncBuiltinESMExports();
if (module.registerHooks) {
  module.registerHooks({
    load(url, context, next) {
      if (url.startsWith('file:')) record(fileURLToPath(url));
      return next(url, context);
    },
  });
} else {
  module.register('./trace-loader.mjs', import.meta.url, { data: { trace } });
}
