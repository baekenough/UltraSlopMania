#!/bin/sh
# Host only. Run from the project root with a full private runtime.
set -eu
: "${UADM_RUNTIME_DIR:?Set UADM_RUNTIME_DIR to a private installation}"
work=$(mktemp -d)
volume="$work/volume"
image="$work/shared.dmg"
mounted=no
cleanup() {
  if [ "$mounted" = yes ]; then hdiutil detach "$volume" || return 1; fi
  if [ -f "$image" ]; then unlink "$image"; fi
  if [ -d "$volume" ]; then rmdir "$volume"; fi
  rmdir "$work"
}
trap cleanup EXIT
mkdir "$volume"
hdiutil create -size 32m -fs MS-DOS -volname UADM -format UDRW "$image"
hdiutil attach -nobrowse -mountpoint "$volume" "$image"
mounted=yes
export UADM_DATA_DIR="$volume/data"
unset UADM_DATA_SHARED
mkdir "$UADM_DATA_DIR"
node --input-type=module <<'JS'
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { png } from './tests/logo/draw.mjs';
import { privateFolder } from './skills/ultra-ai-doc-maker/lib/setup/folder.mjs';
import { loadLogo, saveLogo } from './skills/ultra-ai-doc-maker/lib/logo/store.mjs';
import { loadForm, openOwnForm } from './skills/ultra-ai-doc-maker/lib/forms/fetch.mjs';
const dir = process.env.UADM_DATA_DIR;
await assert.rejects(privateFolder(dir), { code: 'denied' });
process.env.UADM_DATA_SHARED = '1';
await privateFolder(dir);
await assert.rejects(privateFolder(dir, { strict: true }), { code: 'denied' });
const saved = await saveLogo({ institution: '가온시', name: 'mark.png', bytes: png(), agreed: ['use', 'not-seal'] });
assert.equal((await loadLogo('가온시')).sha256, saved.sha256);
const bytes = readFileSync('skills/ultra-ai-doc-maker/data/files/F0088.hwpx');
const { id } = await openOwnForm(bytes, 'form.hwpx');
assert.deepEqual(Buffer.from((await loadForm({ id })).bytes), bytes);
console.log('PASS');
JS
