import { readZip } from '../../../skills/ultra-ai-doc-maker/lib/adapters/zip.mjs';
import { parseXml } from '../../../skills/ultra-ai-doc-maker/lib/adapters/xml.mjs';

// Independent 6.1 subset for the research samples and note fixtures.
function tags(element, name) {
  return Array.from(element.childNodes).filter(node => node.localName === name);
}

function cell(element) {
  const [address] = tags(element, 'cellAddr');
  const [span] = tags(element, 'cellSpan');
  return {
    r: Number(address.getAttribute('rowAddr')),
    c: Number(address.getAttribute('colAddr')),
    rs: Number(span.getAttribute('rowSpan')),
    cs: Number(span.getAttribute('colSpan')),
    content: tags(element, 'subList').flatMap(list),
  };
}

function list(element) {
  const result = [];
  for (const paragraph of tags(element, 'p')) {
    let text = '';
    function flush() {
      if (text) result.push({ kind: 'p', where: 'body', text });
      text = '';
    }
    for (const run of tags(paragraph, 'run')) {
      for (const item of run.childNodes) {
        // The survey uses separate codes for the arrow and direction legend.
        if (item.localName === 't') {
          text += item.textContent.replaceAll('\uf0e8', '➨').replaceAll('\u{f02fc}', '►');
        }
        if (item.localName === 'ctrl') {
          for (const note of item.childNodes) {
            if (!['footNote', 'endNote'].includes(note.localName)) continue;
            flush();
            for (const block of tags(note, 'subList').flatMap(list)) {
              result.push({ ...block, note: note.localName });
            }
          }
        }
        if (item.localName !== 'tbl') continue;
        flush();
        result.push({
          kind: 'table', where: 'body',
          rows: Number(item.getAttribute('rowCnt')), cols: Number(item.getAttribute('colCnt')),
          cells: tags(item, 'tr').flatMap(row => tags(row, 'tc').map(cell)),
        });
      }
    }
    flush();
  }
  return result;
}

/** @param {Uint8Array} bytes */
export async function readHwpxContent(bytes) {
  const parts = await readZip(bytes);
  const xml = new TextDecoder().decode(parts.get('Contents/section0.xml'));
  const document = await parseXml(xml);
  return { content: list(document.documentElement), unread: [] };
}
