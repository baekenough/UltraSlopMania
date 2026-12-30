// Node 20 loads ESM on a separate thread.
import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

let trace;
export function initialize(data) {
  trace = data.trace;
}

export function load(url, context, next) {
  if (url.startsWith('file:')) {
    const path = fileURLToPath(url).replaceAll('\\', '/').normalize('NFC');
    const at = path.indexOf('/node_modules/');
    if (at !== -1) appendFileSync(trace, path.slice(at + 1) + '\n');
  }
  return next(url, context);
}
