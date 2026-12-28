const replacements = new Map(['render', 'text', 'constants'].map(name => [
  new URL(`../../../skills/ultra-ai-slide/lib/core/${name}.mjs`, import.meta.url).href,
  new URL(`./${name}.mjs`, import.meta.url).href,
]));

export function resolve(specifier, context, nextResolve) {
  if (context.parentURL && specifier.startsWith('.')) {
    const url = replacements.get(new URL(specifier, context.parentURL).href);
    if (url) return { url, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
