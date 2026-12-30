// Marks for the tests are drawn here. No picture of a real institution is used.
import { cp, mkdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { deflateSync } from 'node:zlib';
import { ndjson, para } from './helpers.mjs';

const skill = fileURLToPath(new URL('../../skills/ultra-ai-doc-maker/', import.meta.url));
export const secretText = 'photographer-private-note';
export const city = '가온시';

function crc(bytes) {
  let value = 0xffffffff;
  for (const byte of bytes) {
    value ^= byte;
    for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  }
  return (value ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  const size = Buffer.alloc(4);
  const sum = Buffer.alloc(4);
  size.writeUInt32BE(data.length);
  sum.writeUInt32BE(crc(body));
  return Buffer.concat([size, body, sum]);
}

/** A coloured disc with a private text chunk that must never leave the upload. */
export function mark(width = 200, height = 180, colour = [20, 90, 200]) {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.alloc((width * 3 + 1) * height, 255);
  for (let y = 0; y < height; y++) {
    const start = y * (width * 3 + 1);
    rows[start] = 0;
    for (let x = 0; x < width; x++) {
      if (((x - width / 2) / width) ** 2 + ((y - height / 2) / height) ** 2 < 0.2) rows.set(colour, start + 1 + x * 3);
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head),
    chunk('tEXt', Buffer.from('Comment\0' + secretText)), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** @param {{type?:string,institution?:string,text?:string}} [options] */
export function lines({ type = 'letter', institution = city, text = '도서관은 09:00에 문을 엽니다.' } = {}) {
  const official = ['letter', 'internal'].includes(type);
  const foot = {
    t: 'foot', zip: '00000', address: '가온시 가온로 1', site: 'www.example.com', phone: '000-0000-0000',
    fax: '000-0000-0001', email: 'office@example.com', cooperators: [], disclosure: { level: 'public', reasons: [] },
    ...(type === 'letter' && { sender: '가온시장' }),
  };
  return ndjson(
    { t: 'doc', type, title: '도서관 운영 안내', institution, kind: 'local' },
    ...(official ? [{ t: 'head', to: [type === 'letter' ? '해든군수(문화관광과장)' : '내부결재'], via: '' }] : []),
    para(text), ...(official ? [foot] : []),
    { t: 'meta', summary: '도서관 운영 시간', keywords: ['도서관'] }, { t: 'end' },
  );
}

export const entry = (name, changes = {}) => ({
  institution: 'org-' + Buffer.from(name).toString('hex').slice(-12), name,
  page: 'https://www.example.go.kr/symbol', file: 'https://www.example.go.kr/mark.png', format: 'png',
  terms: { id: 'unknown', text: '이용 조건이 적혀 있지 않습니다.', url: null }, access: 'open', checked: '2026-12-30',
  ...changes,
});

/** The unchanged code beside a made-up catalogue. `replace` exchanges single modules to simulate a fault. */
export async function copySkill(dir, catalogue = [], replace = {}) {
  const root = join(dir, 'skill');
  await mkdir(join(root, 'data'), { recursive: true });
  await cp(join(skill, 'lib'), join(root, 'lib'), { recursive: true });
  for (const name of ['ui', 'runtime', 'references', 'scripts', 'SKILL.md']) await symlink(join(skill, name), join(root, name));
  for (const name of ['exchange', 'files', 'form-exclusions.json', 'forms.ndjson', 'institutions.json', 'maps', 'rules.json', 'style.json']) {
    await symlink(join(skill, 'data', name), join(root, 'data', name));
  }
  await writeFile(join(root, 'data/logos.json'), JSON.stringify(catalogue));
  for (const [name, text] of Object.entries(replace)) await writeFile(join(root, 'lib', name), text);
  return name => import(pathToFileURL(join(root, 'lib', name)).href);
}

/** An answer of the office. The counter shows whether the network was asked at all. */
export function office(answer = () => new Response(mark(), { headers: { 'content-type': 'image/png' } })) {
  const asked = [];
  return { asked, async request(address, options) {
    asked.push(address);
    return answer(address, options);
  } };
}
