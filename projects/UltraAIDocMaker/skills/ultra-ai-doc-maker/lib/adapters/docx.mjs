import { loadDependency } from '../setup/runtime.mjs';
import { documentFonts, embedFontFiles, fontTable } from '../docx/fonts.mjs';

/**
 * Only this adapter creates docx objects. All input is plain document data.
 * @typedef {{kind:'text', text:string, style:object} | {kind:'tab', style:object}
 *   | {kind:'footNote'|'endNote', blocks:Block[]}
 *   | {kind:'page', instruction:string} | {kind:'picture', data:Uint8Array,
 *   type:string, width:number, height:number, description:string, floating?:object, crop?:object}} Inline
 * @typedef {{kind:'p', props:object, runs:Inline[]} |
 *   {kind:'table', props:object, rows:Array<{props:object,
 *   cells:Array<{props:object, blocks:Block[]}>}>}} Block
 * @typedef {{props:object, blocks:Block[], headers:Record<string,Block[]>,
 *   footers:Record<string,Block[]>}} Section
 */

function runs(docx, items, fonts) {
  return items.map(item => {
    switch (item.kind) {
      case 'tab':
        return new docx.TextRun({ ...fonts.style(item.style), children: [new docx.Tab()] });
      case 'page':
        return new docx.SimpleField(item.instruction);
      case 'footNote':
        return new docx.FootnoteReferenceRun({ children: blocks(docx, item.blocks, fonts) });
      case 'endNote':
        return new docx.EndnoteReferenceRun({ children: blocks(docx, item.blocks, fonts) });
      case 'picture':
        return new docx.ImageRun({
          type: item.type,
          data: item.data,
          floating: item.floating,
          crop: item.crop,
          transformation: { width: item.width, height: item.height },
          altText: { name: '그림', title: '', description: item.description },
        });
      default:
        // The children API interprets literal strings like CURRENT as fields.
        return new docx.TextRun({ ...fonts.style(item.style), text: item.text });
    }
  });
}

function blocks(docx, items, fonts) {
  return items.map(item => {
    if (item.kind === 'p') {
      return new docx.Paragraph({ ...item.props, children: runs(docx, item.runs, fonts) });
    }
    const rows = item.rows.map(row => {
      const cells = row.cells.map(cell => new docx.TableCell({
        ...cell.props,
        children: blocks(docx, cell.blocks, fonts),
      }));
      return new docx.TableRow({ ...row.props, children: cells });
    });
    return new docx.Table({ ...item.props, rows });
  });
}

function variants(docx, Part, parts, fonts) {
  const result = {};
  for (const [key, items] of Object.entries(parts)) {
    result[key] = new Part({ children: blocks(docx, items, fonts) });
  }
  return result;
}

/**
 * @param {{sections:Section[], metadata:object, reference?:string, embedFonts?:boolean,
 *   loadFont?:typeof import('../fonts/table.mjs').fontBytes}} input
 * @returns {Promise<Uint8Array>}
 */
export async function packDocx({ sections, metadata, reference, embedFonts = false, loadFont }) {
  const docx = await loadDependency('docx');
  const fonts = documentFonts({
    font: { eastAsia: '맑은 고딕', ascii: '맑은 고딕', hAnsi: '맑은 고딕' },
    language: { eastAsia: 'ko-KR', value: 'en-US' },
  }, embedFonts);
  const document = new docx.Document({
    creator: 'UltraAIDocMaker',
    ...metadata,
    styles: { default: { document: { run: fonts.defaults } } },
    evenAndOddHeaderAndFooters: sections.some(s => s.headers.even || s.footers.even),
    sections: sections.map(section => ({
      properties: section.props,
      headers: variants(docx, docx.Header, section.headers, fonts),
      footers: variants(docx, docx.Footer, section.footers, fonts),
      children: blocks(docx, section.blocks, fonts),
    })),
  });
  // ImageRun packages explicit native image types, but only predeclares the
  // common web formats in [Content_Types].xml.
  for (const [extension, mime] of [['tif', 'image/tiff'], ['wmf', 'image/x-wmf']]) {
    document.ContentTypes.addChildElement(new docx.BuilderElement({
      name: 'Default',
      attributes: {
        extension: { key: 'Extension', value: extension },
        contentType: { key: 'ContentType', value: mime },
      },
    }));
  }
  const { table, files } = await fontTable(fonts.names, loadFont);
  const parts = [table];
  if (reference) parts.push(layoutPart(document, reference));
  const bytes = await docx.Packer.toBuffer(document, false, parts);
  return embedFonts ? embedFontFiles(bytes, files) : bytes;
}

function layoutPart(document, reference) {
  // A Custom XML data part has no Word document-property length limit.
  const path = 'customXml/item1.xml';
  document.Document.Relationships.addRelationship('SourceLayout',
    'http://schemas.openxmlformats.org/officeDocument/2006/relationships/customXml', '../' + path);
  const escaped = reference.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const data = '<layout xmlns="urn:ultra-ai-doc-maker:hwpx:1">' + escaped + '</layout>';
  return { path, data };
}
