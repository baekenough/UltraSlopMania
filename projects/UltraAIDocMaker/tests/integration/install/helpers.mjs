// Adapted from UltraAISlide tests/integration/install/helpers.mjs.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const projectRoot = fileURLToPath(new URL('../../../', import.meta.url));

/** New temporary folder, as a real path (the default one on macOS is behind a link). */
export function makeTempRoot() {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'uadm-install-test-')));
}

/** Environment for child processes: nothing of the real home, state folder or configuration gets through. */
export function childEnv(home, extra = {}) {
  const { PATH, SystemRoot } = process.env;
  return { PATH, ...(SystemRoot && { SystemRoot }), HOME: home, USERPROFILE: home, TMPDIR: home, TEMP: home, TMP: home, ...extra };
}

/** Runs a Node script to its end. @returns {Promise<{code:number|null, stdout:string, stderr:string, output:string}>} */
export function runNode(args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000, ...options });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (text) => { stdout += text; });
    child.stderr.setEncoding('utf8').on('data', (text) => { stderr += text; });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr, output: stdout + stderr }));
  });
}

export const hash = (data) => createHash('sha256').update(data).digest('hex');

/** Everything in a folder: relative path -> 'dir', 'link <target>' or the hash of the file. */
export function tree(folder) {
  const found = {};
  const visit = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      const name = path.relative(folder, file).split(path.sep).join('/');
      if (entry.isSymbolicLink()) found[name] = `link ${fs.readlinkSync(file)}`;
      else if (entry.isDirectory()) {
        found[name] = 'dir';
        visit(file);
      } else found[name] = hash(fs.readFileSync(file));
    }
  };
  visit(folder);
  return found;
}

export const exists = (file) => fs.lstatSync(file, { throwIfNoEntry: false }) !== undefined;
export const isLink = (file) => fs.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;
