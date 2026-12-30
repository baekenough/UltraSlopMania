// Adapted from UltraAISlide lib/server/engines/locate.mjs.
import { access, constants, readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';

async function executable(file) {
  try {
    await access(file, constants.X_OK);
    return (await stat(file)).isFile();
  } catch {
    return false;
  }
}

async function folders(dir) {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries.filter(entry => entry.isDirectory()).map(entry => entry.name)
      .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
  } catch {
    return [];
  }
}

/** @param {'claude'|'codex'} tool
 * @param {{env:Record<string,string|undefined>, home?:string}} context
 * @returns {Promise<{path:string, source:'env'|'path'|'app'}|null>} */
export async function locateBinary(tool, { env, home = env.HOME || homedir() }) {
  const override = env['UADM_' + tool.toUpperCase() + '_BIN'];
  if (override && await executable(override)) return { path: resolve(override), source: 'env' };
  for (const dir of (env.PATH || '').split(delimiter).filter(Boolean)) {
    const path = resolve(dir, tool);
    if (await executable(path)) return { path, source: 'path' };
  }
  if (tool === 'codex') {
    const path = '/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex';
    return await executable(path) ? { path, source: 'app' } : null;
  }
  const base = join(home, 'Library/Application Support/Claude/claude-code');
  for (const version of await folders(base)) {
    for (const hash of await folders(join(base, version))) {
      const path = join(base, version, hash, 'claude.app/Contents/MacOS/claude');
      if (await executable(path)) return { path, source: 'app' };
    }
  }
  return null;
}
