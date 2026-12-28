/** @param {string} specifier @param {{parentURL?:string}} context @param {Function} next */
export function resolve(specifier, context, next) {
  const match = /\/lib\/core\/(constants|scene|render)\.mjs$/.exec(specifier);
  if (match) return { url: new URL('./' + match[1] + '.mjs', import.meta.url).href, shortCircuit: true };
  return next(specifier, context);
}
