// Writes a minimal valid PPTX folder by hand and zips it. One named defect at a time.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { execFileSync } from 'node:child_process';
export const DEFECTS = { 'not-a-zip': 'not-a-valid-zip', 'broken-xml': 'invalid-xml', picture: 'picture-on-slide', 'missing-slide': 'slide-count', 'no-notes': 'no-notes', 'broken-link': 'broken-relationship', 'external-link': 'external-link', 'off-slide': 'shape-off-slide', 'text-as-shapes': 'no-editable-text', 'wrong-size': 'wrong-slide-size', 'other-title': 'title-differs-from-html',
  'period-on-slide': 'sentence-ends-with-period', 'period-in-notes': 'sentence-ends-with-period', 'middle-dot': 'middle-dot', 'notes-on-one-line': 'note-line-not-separate' };
const NOTES = ['1. 물 주기는 2024. 5. 1.부터입니다', '흙을 보고 정합니다'];
export const TITLES = ['창가에 두 걸음', '물은 마른 뒤에'];
export const HTML = `<script type="application/json" id="uas-deck">${JSON.stringify({ slides: TITLES.map(title => ({ title, notes: NOTES.join('\n') })) })}</script>`;
export function makePptx(target, d = '') {
  if (d === 'not-a-zip') { writeFileSync(target, 'PK nothing'); return; }
  const dir = target + '.src', put = (f, s) => { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), '<?xml version="1.0" encoding="UTF-8"?>' + s); };
  const ns = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  const T = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/', rels = (...x) => `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${x.map(([t, g, e], i) => `<Relationship Id="rId${i + 1}" Type="${T}${t}" Target="${g}"${e ? ' TargetMode="External"' : ''}/>`).join('')}</Relationships>`;
  const n = d === 'missing-slide' ? [1] : [1, 2];
  const sp = (id, x, w, text) => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="s${id}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x}" y="900000"/><a:ext cx="${w}" cy="900000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>${text ? `<p:txBody><a:bodyPr/>${[text].flat().map(t => `<a:p><a:r><a:t>${t}</a:t></a:r></a:p>`).join('')}</p:txBody>` : ''}</p:sp>`;
  put('[Content_Types].xml', `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/></Types>`);
  put('_rels/.rels', rels(['officeDocument', 'ppt/presentation.xml']));
  put('ppt/presentation.xml', `<p:presentation ${ns}><p:sldIdLst>${n.map(i => `<p:sldId id="${255 + i}" r:id="rId${i}"/>`).join('')}</p:sldIdLst><p:sldSz cx="${d === 'wrong-size' ? 9144000 : 12192000}" cy="6858000"/></p:presentation>`);
  put('ppt/_rels/presentation.xml.rels', rels(...n.map(i => ['slide', `slides/slide${i}.xml`])));
  for (const i of n) {
    const title = d === 'other-title' && i === 2 ? '다른 제목' : TITLES[i - 1] + (d === 'period-on-slide' && i === 2 ? ' 줍니다.' : d === 'middle-dot' && i === 2 ? ' 흙·물' : '');
    put(`ppt/slides/slide${i}.xml`, `<p:sld ${ns}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="12303B"/></a:solidFill></p:bgPr></p:bg><p:spTree>${sp(2, 900000, 3000000)}${d === 'text-as-shapes' ? '' : sp(3, d === 'off-slide' ? 10000000 : 900000, 6000000, title)}${d === 'picture' ? '<p:pic/>' : ''}</p:spTree></p:cSld>${d === 'broken-xml' ? '' : '</p:sld>'}`);
    put(`ppt/slides/_rels/slide${i}.xml.rels`, rels(...(d === 'no-notes' ? [] : [['notesSlide', `../notesSlides/notesSlide${d === 'broken-link' ? 9 : i}.xml`]]), ...(d === 'external-link' ? [['hyperlink', 'https://example.invalid', 1]] : [])));
    if (d !== 'broken-link') put(`ppt/notesSlides/notesSlide${i}.xml`, `<p:notes ${ns}><p:cSld><p:spTree>${sp(2, 0, 100, d === 'notes-on-one-line' ? NOTES.join('\n') : d === 'period-in-notes' ? NOTES.map(x => x + '.') : NOTES)}</p:spTree></p:cSld></p:notes>`);
  }
  execFileSync('zip', ['-qr', target, '.'], { cwd: dir });
  rmSync(dir, { recursive: true });
}
