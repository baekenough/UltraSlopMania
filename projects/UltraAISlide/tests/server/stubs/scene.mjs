export const diffScene = (previous, { kind, tone, bg, elements }) =>
  ({ kind, tone, bg, upsert: elements.map((el,index) => ({ el, index })), remove:[] });
