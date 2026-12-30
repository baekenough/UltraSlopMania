import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DocError } from '../core/types.mjs';
import { loadDependency, runtimeStatus } from '../setup/runtime.mjs';
import { readZip } from './zip.mjs';
import { parseXml } from './xml.mjs';

/** @param {string} markdown @param {object} [options] */
export async function markdownToHwpx(markdown, options = {}) {
  const kordoc = await loadDependency('kordoc');
  const warnings = [];
  try {
    const result = await kordoc.markdownToHwpx(markdown, { ...options, warnings });
    return { bytes: new Uint8Array(result), warnings };
  } catch {
    throw new DocError('hwpx-invalid', 'HWPX 문서를 만들지 못했습니다.');
  }
}

const cfb = Buffer.from('d0cf11e0a1b11ae1', 'hex');
const zipSignature = Buffer.from('504b0304', 'hex');
const hwp3 = Buffer.from('HWP Document File V3.0');
const workerPath = fileURLToPath(new URL('./convert-child.mjs', import.meta.url));

function tooLarge() {
  return new DocError('too-large', 'HWP 변환에 허용된 크기나 시간을 넘었습니다.');
}

function invalidHwp() {
  return new DocError('bad-file', 'HWP 문서를 HWPX로 변환하지 못했습니다.');
}

function convertIsolated(bytes) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--max-old-space-size=512', workerPath], {
      env: { UADM_RUNTIME_DIR: runtimeStatus().dir, KORDOC_OFFLINE: '1' },
      stdio: ['pipe', 'pipe', 'ignore'],
      windowsHide: true,
    });
    const chunks = [];
    let size = 0;
    let failure;
    function stop(error) {
      if (failure) return;
      failure = error;
      child.kill('SIGKILL');
    }
    const timer = setTimeout(() => stop(tooLarge()), 30_000);
    child.once('error', () => stop(invalidHwp()));
    child.stdin.on('error', () => stop(invalidHwp()));
    child.stdout.on('error', () => stop(invalidHwp()));
    child.stdout.on('data', chunk => {
      size += chunk.length;
      if (size > 100_000_000) stop(tooLarge());
      if (!failure) chunks.push(chunk);
    });
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      if (failure) reject(failure);
      else if (code === 8 || signal === 'SIGABRT' || signal === 'SIGKILL') reject(tooLarge());
      else if (code !== 0) reject(invalidHwp());
      else resolve(Buffer.concat(chunks, size));
    });
    child.stdin.end(bytes);
  });
}

/** Every part of a converted form, fresh or from the cache. */
export function checkedPackage(bytes) {
  const entries = readZip(bytes, { hwpx: true });
  const decode = new TextDecoder('utf-8', { fatal: true });
  const required = ['Contents/content.hpf', 'Contents/header.xml', 'Contents/section0.xml'];
  if (decode.decode(entries.get('mimetype')) !== 'application/hwp+zip' ||
      required.some(name => !entries.has(name))) throw invalidHwp();
  for (const [name, data] of entries) {
    if (/\.(xml|hpf|rdf)$/i.test(name)) parseXml(decode.decode(data));
  }
  return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/** @param {Uint8Array} bytes @returns {Promise<Uint8Array>} */
export async function hwpToHwpx(bytes) {
  if (!(bytes instanceof Uint8Array)) throw invalidHwp();
  if (bytes.byteLength > 20_000_000) throw tooLarge();
  if (hwp3.equals(bytes.subarray(0, hwp3.length))) {
    throw new DocError('bad-file', 'HWP 3.0 파일입니다. 한글에서 열어 HWPX로 다시 저장하십시오.');
  }
  try {
    if (zipSignature.equals(bytes.subarray(0, zipSignature.length))) return checkedPackage(bytes);
    if (!cfb.equals(bytes.subarray(0, cfb.length))) throw invalidHwp();
    return checkedPackage(await convertIsolated(bytes));
  } catch (error) {
    if (error instanceof DocError && error.code === 'too-large') throw error;
    throw invalidHwp();
  }
}

/** @param {Uint8Array} bytes @returns {Promise<{ok:boolean,issues:string[]}>} */
export async function validateHwpx(bytes) {
  try {
    readZip(bytes, { hwpx: true });
    const kordoc = await loadDependency('kordoc');
    const { ok, issues } = await kordoc.validateHwpx(bytes);
    return { ok, issues: issues.map(issue => issue.message) };
  } catch (error) {
    if (error instanceof DocError && ['too-large', 'not-set-up'].includes(error.code)) throw error;
    return { ok: false, issues: ['HWPX 문서 구조를 읽지 못했습니다.'] };
  }
}

/** @param {string} text */
export async function lint(text) {
  const kordoc = await loadDependency('kordoc');
  return kordoc.lintGongmunText(text).map(({ rule, line, match, message, suggest }) => ({
    rule, line, match, message, suggest: suggest ?? null,
  }));
}
