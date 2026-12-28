/** @param {Array<{id:string}>} elements @param {{remove:string[],upsert:object[]}} patch */
export function applyScenePatch(elements, patch) {
  const omit = new Set([...patch.remove, ...patch.upsert.map(item => item.el.id)]);
  const next = elements.filter(el => !omit.has(el.id));
  for (const { el, index } of [...patch.upsert].sort((a, b) => a.index - b.index)) next.splice(index, 0, el);
  return next;
}
