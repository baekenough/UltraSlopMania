import { APP_NAME } from '../core/constants.mjs';

const inch = n => n / 96;
const pt = n => n * 0.75;
const color = hex => hex.slice(1);
const box = (x, y, w, h) => ({ x: inch(x), y: inch(y), w: inch(w), h: inch(h) });

/** Convert absolute M L C Z tokens to box-relative coordinates in inches.
 * @param {import('../core/types.mjs').PathElement | import('../core/types.mjs').IconElement} el */
function geometry(el) {
  const icon = el.type === 'icon';
  const scale = icon ? el.size / 24 : 1;
  const dx = (icon ? el.ix : 0) - el.x;
  const dy = (icon ? el.iy : 0) - el.y;
  const tokens = el.d.trim().split(/\s+/);
  let i = 0;
  const point = () => ({
    x: inch(Number(tokens[i++]) * scale + dx),
    y: inch(Number(tokens[i++]) * scale + dy),
  });
  const points = [];
  while (i < tokens.length) {
    switch (tokens[i++]) {
      case 'M': points.push({ ...point(), moveTo: true }); break;
      case 'L': points.push(point()); break;
      case 'C': {
        const a = point();
        const b = point();
        points.push({ ...point(), curve: { type: 'cubic', x1: a.x, y1: a.y, x2: b.x, y2: b.y } });
        break;
      }
      case 'Z': points.push({ close: true }); break;
      default: throw new Error('지원하지 않는 도형 경로입니다.');
    }
  }
  return points;
}

/* Explicit breaks also cover empty layout rows and newlines at the end of a styled run. */
function textRuns(lines, transparency) {
  const runs = [];
  for (const line of lines) {
    if (!line.runs.length) runs.push({ text: '', options: {} });
    for (const run of line.runs) {
      const parts = run.text.split(/\r?\n/);
      parts.forEach((text, i) => runs.push({
        text,
        options: {
          color: color(run.fill), bold: run.weight >= 700, transparency,
          breakLine: i < parts.length - 1,
        },
      }));
    }
    runs.at(-1).options.breakLine = true;
  }
  if (runs.length) runs.at(-1).options.breakLine = false;
  return runs;
}

function paint(slide, el, fontFace, fontScale) {
  const transparency = Math.round((1 - el.opacity) * 100);
  const objectName = el.id;
  if (el.type === 'text') {
    const fontSize = pt(el.size) * fontScale;
    slide.addText(textRuns(el.lines, transparency), {
      ...box(el.x, el.y, el.w, el.h), objectName, fontFace, fontSize, lang: 'ko-KR',
      charSpacing: el.tracking * fontSize, lineSpacing: pt(el.lineHeight),
      align: el.align, valign: 'middle', margin: 0, paraSpaceAfter: 0, paraSpaceBefore: 0,
      wrap: false, autoFit: false,
    });
    return;
  }
  const width = el.type === 'icon' ? el.strokeWidth * el.size / 24 : el.strokeWidth;
  const line = el.stroke && width > 0
    ? { color: color(el.stroke), width: pt(width), transparency }
    : { type: 'none', color: '000000', transparency: 100 };
  const style = { objectName, line };
  if (el.fill) style.fill = { color: color(el.fill), transparency };
  switch (el.type) {
    case 'rect':
      slide.addShape(el.radius ? 'roundRect' : 'rect', {
        ...style, ...box(el.rx, el.ry, el.rw, el.rh), rectRadius: inch(el.radius),
      });
      break;
    case 'ellipse':
      slide.addShape('ellipse', {
        ...style, ...box(el.cx - el.radiusX, el.cy - el.radiusY, el.radiusX * 2, el.radiusY * 2),
      });
      break;
    case 'line': {
      const { x1, x2, y1, y2 } = el;
      if (el.arrow === 'end') line.endArrowType = 'triangle';
      if (el.dash) line.dashType = 'dash';
      slide.addShape('line', {
        ...style, ...box(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1)),
        flipH: x2 < x1, flipV: y2 < y1,
      });
      break;
    }
    case 'path':
    case 'icon':
      slide.addShape('custGeom', { ...style, ...box(el.x, el.y, el.w, el.h), points: geometry(el) });
      break;
    default: throw new Error('지원하지 않는 슬라이드 요소입니다.');
  }
}

/* The notes template has one text run in the body and a separate slide-number field.
   Repeat the original paragraph around each already escaped line, including empty ones. */
function noteParagraphs(xml) {
  const body = /(<a:p><a:r><a:rPr\b[^>]*\/><a:t>)([^<]*)(<\/a:t><\/a:r><a:endParaRPr\b[^>]*\/><\/a:p>)/;
  const result = xml.replace(body, (_, start, text, end) =>
    text.split(/\r?\n/).map(line => start + line + end).join(''));
  if (result === xml) throw new Error('발표자 노트의 문단을 나눌 수 없습니다');
  return result;
}

/* PptxGenJS repeats the same paragraph properties before each styled run. */
function slideParagraphs(xml) {
  return xml.replace(/<a:p>(<a:pPr\b[^>]*>[\s\S]*?<\/a:pPr>)([\s\S]*?)<\/a:p>/g,
    (_, properties, runs) => '<a:p>' + properties + runs.replaceAll(properties, '') + '</a:p>');
}

/* In the bundled PptxGenJS 4.0.1 this instance method receives the populated JSZip
   and the list of tasks awaited before compression. Leave the shared class alone. */
function prepareParagraphs(pptx, scenes) {
  const attach = pptx.createChartMediaRels;
  const indices = new Map(pptx.slides.map((slide, i) => [slide, i]));
  pptx.createChartMediaRels = function (slide, zip, tasks) {
    attach.call(this, slide, zip, tasks);
    const i = indices.get(slide);
    if (i === undefined) return; // Layouts and the master use the same callback.
    const rewrite = async (path, format) => {
      const xml = await zip.file(path).async('string');
      const result = format(xml);
      if (result !== xml) zip.file(path, result);
    };
    if (scenes[i].notes.includes('\n')) {
      tasks.push(rewrite('ppt/notesSlides/notesSlide' + (i + 1) + '.xml', noteParagraphs));
    }
    if (scenes[i].elements.some(el => el.type === 'text' && el.lines.some(line => line.runs.length > 1))) {
      tasks.push(rewrite('ppt/slides/slide' + (i + 1) + '.xml', slideParagraphs));
    }
  };
}

/** @param {import('../core/types.mjs').DeckScene} deck
 * @param {{PptxGenJS?:Function, fontFace?:string, fontScale?:number}} [options]
 * @returns {Promise<Uint8Array>} */
export async function buildPptx(deck, options = {}) {
  const Pptx = options.PptxGenJS ?? (await import('../../vendor/pptxgenjs/pptxgen.mjs')).default;
  const pptx = new Pptx();
  pptx.layout = 'LAYOUT_WIDE';
  pptx.author = APP_NAME;
  pptx.title = deck.title;
  pptx.subject = 'Icons: Lucide, ISC License';
  for (const scene of deck.scenes) {
    const slide = pptx.addSlide();
    slide.background = { color: color(scene.bg) };
    for (const el of scene.elements) paint(slide, el, options.fontFace ?? 'Malgun Gothic', options.fontScale ?? 0.94);
    slide.addNotes(scene.notes);
  }
  if (!options.PptxGenJS || typeof pptx.createChartMediaRels === 'function') prepareParagraphs(pptx, deck.scenes);
  return new Uint8Array(await pptx.write({ outputType: 'uint8array' }));
}
