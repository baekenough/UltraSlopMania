import { placesOf, publicInput, reviewedProposal, unsafeText } from './map.mjs';

/** @typedef {import('./map.mjs').FieldMap} FieldMap
 * @typedef {import('./map.mjs').Address} Address
 * @typedef {import('./map.mjs').Content} Content
 */

function emptyPlace(place) {
  return place.where === 'body' && place.at.p === 0 && !place.spacer && place.empty && !place.nested;
}

/**
 * Content alone carries neither the catalogue id nor a file digest. A proposal
 * must be bound to the opened source by the caller before it can be confirmed.
 * @param {Content} content
 * @param {{id?:string,sha256?:string,hwpx?:Uint8Array}} [source]
 * @returns {{map:FieldMap,unclear:Array<{at:Address,text:string,reason:string}>,human:string[]}}
 */
export function analyseForm(content, source = {}) {
  const { id = '', sha256 = '' } = source;
  const places = placesOf(content, [0], undefined, source.hwpx);
  const reviewed = reviewedProposal(places, source);
  if (reviewed) {
    const labels = reviewed.fields.filter(f => f.kind === 'human').map(f => f.label);
    return { map: reviewed, unclear: [], human: [...new Set(labels)] };
  }
  const fields = [];
  const unclear = [];
  const human = new Set();
  for (const place of places.values()) {
    if (!place || place.readOnly || place.gap) continue;
    const suggestion = place.human ? { kind: 'human', action: 'none', label: place.human } : publicInput(place);
    const { at, text } = place;
    if (suggestion && !unsafeText(text)) {
      if (suggestion.kind === 'human') human.add(suggestion.label);
      fields.push({ key: 'field' + (fields.length + 1), ...suggestion, at, expect: text, required: false });
    } else if (emptyPlace(place) || (!place.spacer && /_{2,}|○{2,}|\[\s*\]|□|[:：]\s*$|^\s*0{2,}\s*$/u.test(text))) {
      unclear.push({ at, text, reason: '빈칸의 용도를 확인하십시오.' });
    }
  }
  const map = { v: 1, form: id, sha256, omit: [], fields };
  return { map, unclear, human: [...human] };
}
