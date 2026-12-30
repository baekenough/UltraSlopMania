import { validateHwpx } from '../adapters/kordoc.mjs';
import { openHwpx } from './package.mjs';

/** @param {Uint8Array} bytes @returns {Promise<{ok:boolean,issues:string[]}>} */
export async function checkHwpx(bytes) {
  try {
    const pkg = await openHwpx(bytes);
    const first = new TextDecoder().decode(bytes.subarray(30, 38));
    if (first !== 'mimetype' || bytes[26] !== 8 || bytes[27] || bytes[8] || bytes[9]) {
      return { ok: false, issues: ['mimetype은 첫 항목에 압축 없이 저장해야 합니다.'] };
    }
    for (const name of pkg.names()) {
      if (/\.(xml|hpf|rdf)$/i.test(name)) pkg.xml(name);
    }
  } catch (error) {
    if (error.code === 'not-set-up' || error.code === 'too-large') throw error;
    return { ok: false, issues: [error.message] };
  }
  return validateHwpx(bytes);
}
