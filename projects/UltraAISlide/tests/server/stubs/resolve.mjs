const names = new Set('constants text spec themes icons art layout scene build-html build-pptx'.split(' '));
export function resolve(specifier, context, next) {
  const match = /\/(?:core|deck)\/([\w-]+)\.mjs$/.exec(specifier);
  if (match && names.has(match[1])) {
    return { url: new URL('./' + match[1] + '.mjs', import.meta.url).href, shortCircuit: true };
  }
  return next(specifier, context);
}
