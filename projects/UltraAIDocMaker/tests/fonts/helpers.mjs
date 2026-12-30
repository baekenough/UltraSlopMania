import { parseXml } from '../../skills/ultra-ai-doc-maker/lib/adapters/xml.mjs';
import { readZip } from '../../skills/ultra-ai-doc-maker/lib/adapters/zip.mjs';
import { model } from '../hwpx/model.mjs';

const decoder = new TextDecoder();
export const elements = (node, name) => Array.from(node.getElementsByTagNameNS('*', name));
const child = (node, name) => Array.from(node?.childNodes ?? []).find(item => item.localName === name);
const attribute = (node, name) => Array.from(node?.attributes ?? []).find(item => item.localName === name)?.value;

async function part(bytes, name) {
  return parseXml(decoder.decode((await readZip(bytes)).get(name)));
}

/** A document with every part that a rule can name. */
export function sample(type, name, kind, date = '2027. 1. 5.') {
  return {
    ...model(type),
    title: '제목글 Title',
    institution: { name, id: null, kind },
    info: { date, dept: '부서글', contact: '담당글' },
    body: [
      { id: 'h1', t: 'heading', level: 1, text: '소제목 Head' },
      { id: 'h2', t: 'heading', level: 2, text: '작은제목' },
      { id: 'p1', t: 'para', text: '본문글 Body 12' },
      { id: 'i1', t: 'item', level: 1, text: '항목일' },
      { id: 'i2', t: 'item', level: 2, text: '항목이' },
      { id: 'i3', t: 'item', level: 3, text: '항목삼' },
      { id: 'n1', t: 'note', text: '참고글' },
      { id: 't1', t: 'table', caption: '표제목', head: ['머리칸', '개수'], rows: [['내용칸', '1']], align: ['left', 'right'] },
      { id: 'p2', t: 'para', text: '끝맺음글' },
    ],
    attachments: [{ title: '붙임글', count: 1, unit: '부' }],
  };
}

export async function section(bytes) {
  return (await part(bytes, 'Contents/section0.xml')).documentElement;
}

export async function hwpxHeader(bytes) {
  return (await part(bytes, 'Contents/header.xml')).documentElement;
}

/** Look of each printed run as "font size bold colour spacing", from the file itself. */
export async function hwpxLooks(bytes) {
  const header = await hwpxHeader(bytes);
  const faces = new Map(elements(header, 'fontface').map(face => [attribute(face, 'lang').toLowerCase(),
    new Map(elements(face, 'font').map(font => [attribute(font, 'id'), attribute(font, 'face')]))]));
  const styles = name => new Map(elements(header, name).map(style => [attribute(style, 'id'), style]));
  const [characters, paragraphs] = [styles('charPr'), styles('paraPr')];
  const looks = new Map();
  for (const run of elements(await section(bytes), 'run')) {
    const text = Array.from(run.childNodes).filter(node => node.localName === 't').map(t => t.textContent).join('').trim();
    if (!text) continue;
    const style = characters.get(attribute(run, 'charPrIDRef'));
    const names = new Set(Array.from(elements(style, 'fontRef')[0].attributes, ref => faces.get(ref.name).get(ref.value)));
    const [line] = elements(paragraphs.get(attribute(run.parentNode, 'paraPrIDRef')), 'lineSpacing');
    looks.set(text, [[...names].join('+'), Number(attribute(style, 'height')) / 100, child(style, 'bold') ? 'bold' : 'plain',
      attribute(style, 'textColor').slice(1), Number(attribute(line, 'value'))].join(' '));
  }
  return looks;
}

/** The same from the DOCX, where a line has an exact height in twentieths of a point. */
export async function docxLooks(bytes) {
  const looks = new Map();
  for (const run of elements(await part(bytes, 'word/document.xml'), 'r')) {
    const text = elements(run, 't').map(t => t.textContent).join('').trim();
    if (!text) continue;
    const style = child(run, 'rPr');
    const fonts = child(style, 'rFonts');
    const names = new Set(['ascii', 'hAnsi', 'eastAsia', 'cs'].map(name => attribute(fonts, name)));
    const bold = child(style, 'b');
    const size = Number(attribute(child(style, 'sz'), 'val')) / 2;
    const line = child(child(run.parentNode, 'pPr'), 'spacing');
    const spacing = attribute(line, 'lineRule') === 'exact' ? Number(attribute(line, 'line')) / size * 5 : NaN;
    looks.set(text, [[...names].join('+'), size,
      bold && !['false', '0'].includes(attribute(bold, 'val')) ? 'bold' : 'plain',
      attribute(child(style, 'color'), 'val') ?? '000000', spacing].join(' '));
  }
  return looks;
}
