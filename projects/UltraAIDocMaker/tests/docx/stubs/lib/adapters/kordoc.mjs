import { loadDependency } from '../../../../../skills/ultra-ai-doc-maker/lib/setup/runtime.mjs';

/** Parse the exact byte range, including when the input is a pooled Buffer. */
export async function parseWithKordoc(bytes) {
  const kordoc = await loadDependency('kordoc');
  return kordoc.parse(Uint8Array.from(bytes).buffer);
}
