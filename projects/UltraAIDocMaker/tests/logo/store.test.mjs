import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmod, link, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { deflateSync } from 'node:zlib';
import { listLogos, loadLogo, markOwner, removeLogo, saveLogo } from '../../skills/ultra-ai-doc-maker/lib/logo/store.mjs';
import { sharedWarning } from '../../skills/ultra-ai-doc-maker/lib/setup/folder.mjs';
import { checkPicture } from '../../skills/ultra-ai-doc-maker/lib/logo/picture.mjs';
import { chunk, jpeg, pixels, png } from './draw.mjs';

// Otherwise the path of the state folder asks for the user too and hides one check of an owner.
process.env.UADM_STATE_DIR ??= join(tmpdir(), 'uadm-logo-state');

const agreed = ['use', 'not-seal'];
const bytes = png();
const code = expected => error => error.code === expected;

async function home(t) {
  const root = await mkdtemp(join(tmpdir(), 'uadm-logo-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return { root, env: { UADM_DATA_DIR: join(root, 'data') }, logos: join(root, 'data', '.logos') };
}

async function recordFile(logos) {
  const [name] = await readdir(logos);
  return join(logos, name);
}

test('L2 one private file, exact name, cleaned picture', async t => {
  const { root, env, logos } = await home(t);
  assert.equal(await loadLogo('가온시', env), null);
  assert.deepEqual(await listLogos(env), []);
  assert.deepEqual(await readdir(root), []);
  const source = png({ extra: [chunk('tEXt', Buffer.from('Author\0비밀'))] });
  const saved = await saveLogo({ institution: '가온시', bytes: source, name: '내 로고.png', agreed }, env);
  assert.equal(saved.replaced, false);
  assert.equal(saved.source, null);
  assert.match(saved.registered, /^\d{4}-\d{2}-\d{2}$/);
  const loaded = await loadLogo('가 온 시', env);
  assert.deepEqual(loaded.bytes, checkPicture(source, 'a.png').bytes);
  assert.equal(createHash('sha256').update(loaded.bytes).digest('hex'), saved.sha256);
  for (const other of ['가온시보건소', '가온', '해든군', '', null]) assert.equal(await loadLogo(other, env), null);
  if (process.platform !== 'win32') {
    assert.equal((await stat(logos)).mode & 0o777, 0o700);
    assert.equal((await stat(await recordFile(logos))).mode & 0o777, 0o600);
  }
  const text = await readFile(await recordFile(logos), 'utf8');
  assert.ok(!/비밀|내 로고|Author/.test(text) && !text.includes(root));
  assert.deepEqual(await readdir(join(root, 'data')), ['.logos']);
});

test('L2 composed and decomposed Hangul are the same institution', async t => {
  const { env, logos } = await home(t);
  await saveLogo({ institution: '가온시'.normalize('NFD'), bytes, name: 'a.png', agreed }, env);
  assert.equal((await loadLogo('가온시', env)).institution, '가온시');
  const again = await saveLogo({ institution: '가온시', bytes: jpeg(), name: 'a.jpg', agreed }, env);
  assert.equal(again.replaced, true);
  assert.deepEqual([(await loadLogo('가온시', env)).type, (await loadLogo('가온시', env)).width], ['png', 200]);
  assert.equal((await readdir(logos)).length, 1);
});

test('L6 consent, seals and names', async t => {
  const { root, env } = await home(t);
  for (const given of [undefined, [], ['use'], ['not-seal'], 'use,not-seal', ['use', 'use'], ['use', 'not-seal', 'all']]) {
    await assert.rejects(saveLogo({ institution: '가온시', bytes, name: 'a.png', agreed: given }, env), code('consent-needed'));
  }
  for (const name of ['관인.png', '가온시장직인.png', '직인파일.png', '시장 서명 스캔.png', '사인.png', '도장(최종).png',
    'official-seal.png', 'Signature_2.png', 'STAMP.png', '관인'.normalize('NFD') + '.png', '관인로고.png', '직인마크.png',
    '서명란.png', 'officialseal.png', '가온시직인원본.png', '관인최종.png', '서명완료.png', '시장사인.png', '시장직인사본.png',
    '시장직인사진.png', '기관인사본.png', '기관인원본.png', '공사인감.png', '부서명_서명.png', '직\u200b인.png', 'timestamp_stamp.png']) {
    await assert.rejects(saveLogo({ institution: '가온시', bytes, name, agreed }, env), error =>
      error.code === 'human-only' && error.message.startsWith('파일 이름에') && !error.message.includes(name), name);
  }
  for (const institution of ['', '  ', 'a'.repeat(121), '가온시\u202e', '가온\n시', '가온시\n', '가온\u2028시', '가온\u3164시', '가온\u200b시',
    '\ud800', null, 7]) {
    await assert.rejects(saveLogo({ institution, bytes, name: 'a.png', agreed }, env), code('usage'));
    assert.throws(() => markOwner(institution), code('usage'));
  }
  assert.deepEqual(await readdir(root), []);
  for (const name of ['조직인사과 로고.png', '태권도장협회.png', '디자인.png', 'sealand.png', '회사인증로고.png', '도서명.png', '부서명.png',
    '보고서명 로고.png', '기관인증마크.png', '조사인력.png', '노인감사 로고.png', '청도장학회.png', '관계인.png', '세계인의날.png', 'logo_timestamp.png']) {
    await saveLogo({ institution: '가온시', bytes, name, agreed }, env);
  }
  await saveLogo({ institution: '../../가온시', bytes, name: '../a.png', agreed }, env);
  assert.deepEqual(await readdir(root), ['data']);
});

test('L2 the length of a name counts composed letters', async t => {
  const { env } = await home(t);
  const long = '가온각'.repeat(40);
  assert.equal(markOwner(' ' + long.normalize('NFD') + ' '), long);
  await saveLogo({ institution: long.normalize('NFD'), bytes, name: 'a.png', agreed }, env);
  for (const form of ['NFC', 'NFD']) assert.equal((await loadLogo(long.normalize(form), env)).institution, long);
  assert.equal(await loadLogo(long + '가', env), null);
});

test('L2 a source must be the page of this institution', async t => {
  const { env } = await home(t);
  for (const source of ['', 'https://www.example.go.kr/', 7]) {
    await assert.rejects(saveLogo({ institution: '가온시', bytes, name: 'a.png', agreed, source }, env), code('usage'));
  }
});

test('L2 every damaged field means no mark, never another one', async t => {
  const { env, logos } = await home(t);
  await saveLogo({ institution: '가온시', bytes, name: 'a.png', agreed }, env);
  const file = await recordFile(logos);
  const good = JSON.parse(await readFile(file, 'utf8'));
  const other = Buffer.from(checkPicture(png({ width: 100, height: 100 }), 'a.png').bytes);
  const dirty = png({ extra: [chunk('tEXt', Buffer.from('a\0b'))] });
  const changes = {
    v: 2, institution: '해든군', type: 'jpeg', width: 301, height: '300', sha256: '0'.repeat(64), registered: 'today',
    agreed: ['use'], source: 5, data: other.toString('base64'),
  };
  for (const [key, value] of Object.entries(changes)) {
    await writeFile(file, JSON.stringify({ ...good, [key]: value }));
    await assert.rejects(loadLogo('가온시', env), code('bad-file'), key);
    const { [key]: gone, ...rest } = good;
    await writeFile(file, JSON.stringify(rest));
    await assert.rejects(loadLogo('가온시', env), code('bad-file'), 'without ' + key);
  }
  const digest = value => createHash('sha256').update(value).digest('hex');
  const texts = ['', '[]', 'null', '{', JSON.stringify({ ...good, more: 1 }), JSON.stringify({ ...good, data: good.data + '\n' }), 'x'.repeat(2_000_000)];
  for (const text of texts) {
    await writeFile(file, text);
    await assert.rejects(loadLogo('가온시', env), code('bad-file'));
  }
  // Foreign bytes with a matching hash, and the same pixels packed by another zlib: only the picture built anew is used.
  const packed = png({ data: [chunk('IDAT', deflateSync(pixels(300, 300), { level: 1 }))] });
  for (const stored of [dirty, packed]) {
    await writeFile(file, JSON.stringify({ ...good, data: stored.toString('base64'), sha256: digest(stored) }));
    const loaded = await loadLogo('가온시', env);
    assert.ok(!Buffer.from(loaded.bytes).includes('tEXt'));
    assert.equal(loaded.sha256, digest(loaded.bytes));
    assert.deepEqual(loaded.bytes, checkPicture(stored, 'a.png').bytes);
  }
  await writeFile(file, JSON.stringify({ ...good, width: 1 }));
  assert.deepEqual(await listLogos(env), [{ institution: '가온시', damaged: true }]);
  assert.deepEqual(await removeLogo('가온시', env), { removed: true });
  assert.deepEqual(await removeLogo('가온시', env), { removed: false });
});

test('L2 a stored source must be official, a date real, the consent exact', async t => {
  const { env, logos } = await home(t);
  await saveLogo({ institution: '가온시', bytes, name: 'a.png', agreed }, env);
  const file = await recordFile(logos);
  const good = JSON.parse(await readFile(file, 'utf8'));
  const load = async change => {
    await writeFile(file, JSON.stringify({ ...good, ...change }));
    return loadLogo('가온시', env);
  };
  // The entry may have left the catalogue. An official address still counts.
  for (const source of [null, 'https://www.gaon.example.go.kr/symbol?id=1']) assert.equal((await load({ source })).source, source);
  assert.equal((await load({ registered: '2028-02-29' })).registered, '2028-02-29');
  const wrong = [
    ...['', 'javascript:alert(1)', 'https://evil.example/', 'http://www.gaon.go.kr/', 'https://www.gaon.go.kr/\u202e', 'https://www.gaon.go.kr:443/',
      'https://www.gbe.kr/symbol', '/Users/hong/logo.png', 'https://www.gaon.go.kr/' + 'a'.repeat(2000), {}].map(source => ({ source })),
    ...['2026-02-30', '0000-00-00', '2026-13-01', '2027-02-29', '2026-12-30\n', '2026-1-1', 20261230].map(registered => ({ registered })),
    ...[['use', 'not-seal', 'x'], ['use', 'use'], ['use', 'not-seal', 'use'], 'use,not-seal', { length: 2 }].map(value => ({ agreed: value })),
    ...['가온시 ', '가 온 시\u200b', '가온시'.normalize('NFD')].map(institution => ({ institution })),
  ];
  for (const change of wrong) {
    await assert.rejects(load(change), error => error.code === 'bad-file' && !/evil|Users|script/.test(error.message), JSON.stringify(change));
    const [entry] = await listLogos(env);
    assert.deepEqual([entry.damaged, 'source' in entry], [true, false]);
  }
});

test('L2 a record copied to another name does not count', async t => {
  const { env, logos } = await home(t);
  await saveLogo({ institution: '가온시', bytes, name: 'a.png', agreed }, env);
  const first = await recordFile(logos);
  await saveLogo({ institution: '해든군', bytes, name: 'a.png', agreed }, env);
  const names = await readdir(logos);
  const second = join(logos, names.find(name => !first.endsWith(name)));
  await writeFile(second, await readFile(first));
  await assert.rejects(loadLogo('해든군', env), code('bad-file'));
  assert.deepEqual((await listLogos(env)).map(item => Boolean(item.damaged)).sort(), [false, true]);
});

test('L2 links and open permissions refused', { skip: process.platform === 'win32' }, async t => {
  const { root, env, logos } = await home(t);
  await saveLogo({ institution: '가온시', bytes, name: 'a.png', agreed }, env);
  const file = await recordFile(logos);
  // Open to others is no damage: the text says what to do about it.
  await chmod(file, 0o644);
  await assert.rejects(loadLogo('가온시', env), error => error.code === 'denied' && error.message === sharedWarning);
  assert.deepEqual(await listLogos(env), [{ institution: null, denied: true }]);
  await chmod(file, 0o600);
  const outside = join(root, 'outside.json');
  await rename(file, outside);
  await symlink(outside, file);
  await assert.rejects(loadLogo('가온시', env), code('bad-file'));
  const before = await readFile(outside);
  await saveLogo({ institution: '가온시', bytes: jpeg(), name: 'a.jpg', agreed }, env);
  assert.deepEqual(await readFile(outside), before);
  assert.deepEqual([(await loadLogo('가온시', env)).type, (await loadLogo('가온시', env)).width], ['png', 200]);
  await rm(logos, { recursive: true });
  await mkdir(join(root, 'elsewhere'), { mode: 0o700 });
  await symlink(join(root, 'elsewhere'), logos);
  await assert.rejects(loadLogo('가온시', env), code('denied'));
  await assert.rejects(listLogos(env), code('denied'));
  await assert.rejects(removeLogo('가온시', env), code('denied'));
  await assert.rejects(saveLogo({ institution: '가온시', bytes, name: 'a.png', agreed }, env), code('denied'));
  assert.deepEqual(await readdir(join(root, 'elsewhere')), []);
});

test('L2 folders open to others, foreign owners and second links refused', { skip: process.platform === 'win32' }, async t => {
  const { root, env, logos } = await home(t);
  await saveLogo({ institution: '가온시', bytes, name: 'a.png', agreed }, env);
  await chmod(logos, 0o755);
  await assert.rejects(loadLogo('가온시', env), code('denied'));
  await assert.rejects(removeLogo('가온시', env), code('denied'));
  await chmod(logos, 0o700);

  // Folders and record are asked in turn. Each of them alone must be enough for a refusal.
  const uid = process.getuid();
  let asked = 0;
  let foreign = -1;
  const owner = t.mock.method(process, 'getuid', () => asked++ === foreign ? uid + 1 : uid);
  await loadLogo('가온시', env);
  const total = asked;
  assert.ok(total >= 3);
  for (foreign = 0; foreign < total; foreign++) {
    asked = 0;
    await assert.rejects(loadLogo('가온시', env), code('denied'));
  }
  owner.mock.restore();

  await link(await recordFile(logos), join(root, 'second.json'));
  await assert.rejects(loadLogo('가온시', env), code('bad-file'));
});

test('L2 reading while the mark is replaced never finds a damaged one', async t => {
  const { env } = await home(t);
  await saveLogo({ institution: '가온시', bytes, name: 'a.png', agreed }, env);
  let busy = true;
  const reading = (async () => {
    let count = 0;
    while (busy) count += (await loadLogo('가온시', env)) ? 1 : 0;
    return count;
  })();
  for (let i = 0; i < 60; i++) await saveLogo({ institution: '가온시', bytes, name: 'a.png', agreed }, env);
  busy = false;
  assert.ok(await reading > 0);
});

test('L2 small pictures are taken with a hint, several institutions listed', async t => {
  const { env } = await home(t);
  const small = await saveLogo({ institution: '해든군', bytes: png({ width: 100, height: 90 }), name: 'a.png', agreed }, env);
  assert.match(small.hint, /거칠게/);
  assert.equal((await saveLogo({ institution: '가온시', bytes, name: 'a.png', agreed }, env)).hint, null);
  const list = await listLogos(env);
  assert.deepEqual(list.map(item => item.institution), ['가온시', '해든군']);
  assert.ok(list.every(item => !('bytes' in item) && !('data' in item)));
});
