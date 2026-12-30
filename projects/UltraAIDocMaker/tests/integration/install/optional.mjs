// Calls the places in kordoc that import optional packages, and prints what each one answers.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const [, , root, list] = process.argv;
const names = list.split(',');
const dist = join(root, 'node_modules/kordoc/dist');
const code = new Map(fs.readdirSync(dist).filter(name => name.endsWith('.js'))
  .map(name => [name, fs.readFileSync(join(dist, name), 'utf8')]));
const load = name => import(pathToFileURL(join(dist, name)).href);
// Names of the parts change with every version, their functions do not.
async function functions(...names) {
  for (const [name, text] of code) {
    const list = /export \{([^}]*)\}/.exec(text)?.[1].split(',').map(item => item.trim()) ?? [];
    if (names.every(item => list.includes(item))) return load(name);
  }
  throw new Error('kordoc has no part with ' + names);
}
const why = error => error.message.split('원인:')[0].trim();
async function answer(run) {
  try {
    return { value: String(await run()) };
  } catch (error) {
    return { error: why(error) };
  }
}

const { loadSharp } = await functions('flushHeifCache', 'loadSharp');
const heic = await functions('hasLibheif', 'heicToRgba');
const { loadQrReader } = await functions('loadQrReader');
const { FormulaPipeline } = await functions('FormulaPipeline');
const { rasterizeSvg } = await functions('rasterizeSvg');
const { renderHtmlToPdf, markdownToPdf } = await functions('renderHtmlToPdf');
const { decodeToRgba } = await functions('decodeToRgba');
const { renderPdfPageImages } = await functions('renderPdfPageImages', 'runPdfOcr');
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>';
const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const calls = {
  sharp: loadSharp, picture: () => rasterizeSvg(svg, 4), image: () => decodeToRgba(png), qr: loadQrReader,
  heic: heic.hasLibheif, heicPixels: () => heic.heicToRgba(png), formula: () => FormulaPipeline.create(),
  html: () => renderHtmlToPdf('<p>1</p>'), markdown: () => markdownToPdf('1'),
  pages: () => renderPdfPageImages(png, [1], {}),
};
const answers = {};
for (const [name, run] of Object.entries(calls)) answers[name] = await answer(run);
// It asks for four packages at once and names the one that fails first.
answers.formula.error = answers.formula.error.replace(new RegExp(names.join('|'), 'g'), 'package');

// kordoc also asks for the place of a package without loading it.
const resolved = {};
for (const [name, text] of code) {
  const require = createRequire(join(dist, name));
  for (const [, wanted] of text.matchAll(/\b(?:import|resolve)\("([^".:][^"]*)"\)/g)) {
    if (!names.some(item => wanted === item || wanted.startsWith(item + '/'))) continue;
    try {
      resolved[wanted] = require.resolve(wanted);
    } catch {
      resolved[wanted] ??= null;
    }
  }
}
process.stdout.write(JSON.stringify({ answers, resolved }));
