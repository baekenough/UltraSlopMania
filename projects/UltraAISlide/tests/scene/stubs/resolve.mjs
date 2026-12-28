export function resolve(specifier, context, next) {
  const match = /\/vendor\/(?:lucide\/(icons)|pretendard\/(metrics))\.mjs$/.exec(specifier);
  if (!match) return next(specifier, context);
  return { url: new URL((match[1] || match[2]) + '.mjs', import.meta.url).href, shortCircuit: true };
}
