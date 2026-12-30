import { DocError } from '../core/types.mjs';
import { models } from './models.mjs';

/**
 * @typedef {{severity:'error'|'warning', path:string, message:string, source:string}} Issue
 * @typedef {{nodeType:number, nodeName:string, nodeValue?:string|null,
 *   attributes?:ArrayLike<{name:string,value:string}>, childNodes?:ArrayLike<XmlNode>}} XmlNode
 */

export const maxDepth = 100;
export const distribution = '행정안전부고시 제2025-74호(2025-12-28 시행)';
export const connection = '행정안전부고시 제2025-76호(2025-12-28 시행)';

const sources = {
  pack: distribution + ' 붙임 1 32쪽 pack.dtd',
  pubdoc: distribution + ' 붙임 2 33~39쪽 pubdoc.dtd, xhtml4pubdoc.mod',
  exchangepack: connection + ' 제3장 53쪽 exchangepack.dtd',
};

// XML 1.0 Name, shared by element names, IDs and ID references.
const start = ':A-Z_a-z\\xC0-\\xD6\\xD8-\\xF6\\xF8-\\u02FF\\u0370-\\u037D\\u037F-\\u1FFF'
  + '\\u200C-\\u200D\\u2070-\\u218F\\u2C00-\\u2FEF\\u3001-\\uD7FF\\uF900-\\uFDCF'
  + '\\uFDF0-\\uFFFD\\u{10000}-\\u{EFFFF}';
export const xmlName = '[' + start + '][' + start + '.0-9\\xB7\\u0300-\\u036F\\u203F-\\u2040-]*';
const idName = new RegExp('^' + xmlName + '$', 'u');

// Only trusted declarations are compiled. A quantifier applies to a whole
// element name, including its separator. Mixed content is an unordered set.
function compile(rule) {
  if (rule === 'EMPTY') return nodes => nodes.length === 0;
  if (rule.includes('#PCDATA')) {
    const allowed = new Set(rule.match(/[a-z]+/g));
    return nodes => nodes.every(node => node.nodeType !== 1 || allowed.has(node.nodeName));
  }

  const sequence = new RegExp('^' + rule.replace(/[a-z-]+/g, '(?:$& )').replaceAll(',', '') + '$');
  return nodes => {
    let names = '';
    for (const node of nodes) {
      if (node.nodeType === 1) names += node.nodeName + ' ';
      if (node.nodeType === 4 || (node.nodeType === 3 && /[^ \t\r\n]/.test(node.nodeValue))) return false;
    }
    return sequence.test(names);
  };
}

const matches = new Map();
for (const { elements } of Object.values(models)) {
  for (const rule of Object.values(elements)) {
    if (!matches.has(rule)) matches.set(rule, compile(rule));
  }
}

function checkValue(type, value, path, state) {
  if (type === 'CDATA') return;
  if (type === 'IDREFS') {
    state.references.push({ path, value });
    return;
  }
  const token = /^[ \t\r\n]*([^ \t\r\n]+)[ \t\r\n]*$/.exec(value)?.[1] ?? '';
  if (type === 'ID') {
    if (!idName.test(token)) state.error(path, 'ID 형식이 맞지 않습니다.');
    else if (state.ids.has(token)) state.error(path, '같은 ID가 두 번 나옵니다.');
    else state.ids.add(token);
  } else if (!type.slice(1, -1).split('|').includes(token)) {
    state.error(path, '허용된 속성값은 ' + type + '입니다.');
  }
}

function checkReferences(state) {
  for (const { path, value } of state.references) {
    if (!/[^ \t\r\n]/.test(value)) state.error(path, '참조할 ID가 없습니다.');
    for (const [id] of value.matchAll(/[^ \t\r\n]+/g)) {
      if (!idName.test(id)) {
        state.error(path, 'ID 참조 형식이 맞지 않습니다.');
        break;
      }
      if (!state.ids.has(id)) {
        state.error(path, '참조한 ID가 없습니다.');
        break;
      }
    }
  }
}

function checkAttributes(node, path, state) {
  const rules = state.model.attributes[node.nodeName] ?? {};
  const seen = new Set();
  for (const { name, value } of Array.from(node.attributes ?? [])) {
    const at = path + '/@' + name.slice(0, 64);
    if (!Object.hasOwn(rules, name)) state.error(at, '정의되지 않은 속성입니다.');
    else if (seen.has(name)) state.error(at, '같은 속성이 두 번 나옵니다.');
    else checkValue(rules[name].split(' ')[0], value, at, state);
    seen.add(name);
  }
  for (const [name, rule] of Object.entries(rules)) {
    if (rule.endsWith('#REQUIRED') && !seen.has(name)) {
      state.error(path + '/@' + name, '필수 속성이 없습니다.');
    }
  }
}

function visit(node, path, depth, state) {
  if (depth > maxDepth) throw new DocError('too-large', 'XML 깊이가 100단계를 넘습니다.');
  if (!Object.hasOwn(state.model.elements, node.nodeName)) {
    state.error(path, '정의되지 않은 요소입니다.');
    return;
  }
  const rule = state.model.elements[node.nodeName];
  const nodes = Array.from(node.childNodes ?? []);
  if (!matches.get(rule)(nodes)) {
    state.error(path, '내용이나 요소의 순서·개수가 맞지 않습니다. 기준은 ' + rule + '입니다.');
  }
  checkAttributes(node, path, state);
  const counts = new Map();
  for (const child of nodes) {
    if (child.nodeType !== 1) continue;
    const name = child.nodeName;
    const index = (counts.get(name) ?? 0) + 1;
    counts.set(name, index);
    const suffix = index === 1 ? '' : '[' + index + ']';
    visit(child, path + '/' + name.slice(0, 64) + suffix, depth + 1, state);
  }
}

/**
 * Validate a DOM document or an element without following its document type.
 * @param {{documentElement:XmlNode}|XmlNode} document
 * @param {'pack'|'pubdoc'|'exchangepack'} modelName
 * @returns {Issue[]}
 */
export function checkStructure(document, modelName) {
  if (!Object.hasOwn(models, modelName)) {
    throw new DocError('bad-file', '검사할 수 없는 문서 종류입니다.');
  }
  const root = document?.documentElement ?? document;
  const issues = [];
  const state = {
    model: models[modelName],
    ids: new Set(),
    references: [],
    error(path, message) {
      if (issues.length < 200) issues.push({ severity: 'error', path, message, source: sources[modelName] });
    },
  };
  if (root?.nodeType !== 1 || root.nodeName !== modelName) {
    state.error('/', '최상위 요소는 ' + modelName + '이어야 합니다.');
    return issues;
  }
  visit(root, '/' + modelName, 1, state);
  checkReferences(state);
  return issues;
}
