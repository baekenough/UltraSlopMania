// Independent XML checks on the local corpus, including in-memory Word edits.
import assert from 'node:assert/strict';
import { writeXml } from '../../skills/ultra-ai-doc-maker/lib/adapters/xml.mjs';
import { writeZip } from '../../skills/ultra-ai-doc-maker/lib/adapters/zip.mjs';
import { readDocxContent } from '../../skills/ultra-ai-doc-maker/lib/docx/content.mjs';
import { compareContent } from '../../skills/ultra-ai-doc-maker/lib/docx/parity.mjs';

const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const all = (node, tag) => Array.from(node.getElementsByTagNameNS(word, tag));
const child = (node, tag) => Array.from(node?.childNodes ?? []).find(item => item.localName === tag);
const text = node => all(node, 't').map(t => t.textContent).join('').trim();

export const visibility = {
  shortLines: 0, sameColor: 0, sameColorForms: 0, runs: 0, behind: 0, frames: 0,
  whiteTests: 0, whiteDetected: 0, mergeTests: 0, mergeDetected: 0, mergeByNote: 0,
};

function fill(node, tag) {
  return child(child(node, tag), 'shd')?.getAttribute('w:fill');
}

function background(run) {
  const highlight = child(child(run, 'rPr'), 'highlight');
  if (highlight) return highlight.getAttribute('w:val');
  for (let n = run; n; n = n.parentNode) {
    if (!['tc', 'tbl', 'p', 'r'].includes(n.localName)) continue;
    const rgb = fill(n, n.localName + 'Pr');
    if (rgb && rgb !== 'auto') return rgb.toUpperCase();
  }
  return child(run.ownerDocument.documentElement, 'background')?.getAttribute('w:color') || 'FFFFFF';
}

function inspectParagraphs(paragraphs) {
  for (const p of paragraphs) {
    const spacing = child(child(p, 'pPr'), 'spacing');
    if (spacing?.getAttribute('w:lineRule') !== 'exact') continue;
    const line = Number(spacing.getAttribute('w:line'));
    const tooLarge = all(p, 'r').some(run => {
      const size = Number(child(child(run, 'rPr'), 'sz')?.getAttribute('w:val')) || 20;
      return line < size * 10 * 0.85 && text(run);
    });
    if (tooLarge) visibility.shortLines++;
  }
}

async function compareEdit(entries, doc, before) {
  const parts = new Map(entries);
  parts.set('word/document.xml', new TextEncoder().encode(writeXml(doc)));
  return compareContent(before, await readDocxContent(writeZip(parts)));
}

async function whiteEdit(entries, doc, before, color) {
  const original = color.getAttribute('w:val');
  color.setAttributeNS(word, 'w:val', 'FFFFFF');
  const result = await compareEdit(entries, doc, before);
  color.setAttributeNS(word, 'w:val', original);
  visibility.whiteTests++;
  if (!result.equal && result.differences.some(item => item.path.startsWith('visibility.'))) {
    visibility.whiteDetected++;
  }
}

async function mergeEdit(entries, doc, before, paragraphs) {
  const pairs = paragraphs.filter(p => p.nextSibling?.localName === 'p' && text(p) && text(p.nextSibling));
  if (!pairs.length) return;
  const nearNote = pairs.find(p => all(p, 'footnoteReference').length && !text(p.lastChild));
  const first = nearNote || pairs[0];
  if (nearNote) visibility.mergeByNote++;
  const second = first.nextSibling;
  for (const part of Array.from(second.childNodes)) {
    if (part.localName !== 'pPr') first.appendChild(part);
  }
  second.parentNode.removeChild(second);
  const result = await compareEdit(entries, doc, before);
  visibility.mergeTests++;
  if (!result.equal) visibility.mergeDetected++;
}

export async function inspectVisibility(entries, doc, before, accepted, lost) {
  const paragraphs = all(doc, 'p');
  inspectParagraphs(paragraphs);
  visibility.behind += Array.from(doc.getElementsByTagNameNS('*', 'anchor'))
    .filter(n => ['1', 'true'].includes(n.getAttribute('behindDoc'))).length;
  visibility.frames += all(doc, 'framePr').length;
  let whiteCandidate;
  let matches = 0;
  for (const run of all(doc, 'r')) {
    if (!text(run)) continue;
    visibility.runs++;
    const color = child(child(run, 'rPr'), 'color');
    const ink = color?.getAttribute('w:val')?.toUpperCase() || '000000';
    const ground = background(run);
    if (ground === ink) matches++;
    if (!whiteCandidate && ground === 'FFFFFF' && color && ink !== 'FFFFFF') whiteCandidate = color;
  }
  if (matches) {
    visibility.sameColor += matches;
    visibility.sameColorForms++;
    assert.ok(lost.some(entry => !entry.text && entry.what.includes('원본에서 글자색')));
  }
  if (!accepted) return;
  assert.ok(whiteCandidate);
  await whiteEdit(entries, doc, before, whiteCandidate);
  await mergeEdit(entries, doc, before, paragraphs);
}
