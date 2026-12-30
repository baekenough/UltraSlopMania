// Adapted from UltraAISlide lib/server/launch-config.mjs.
import { randomUUID } from 'node:crypto';
import { access, constants, lstat, stat, mkdir, realpath, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { delimiter, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_ID } from '../core/constants.mjs';

async function nodeEntry(env, cwd) {
  for (const folder of (env.PATH ?? '').split(delimiter).filter(Boolean)) {
    const entry = resolve(cwd, folder, process.platform === 'win32' ? 'node.exe' : 'node');
    try {
      await access(entry, constants.X_OK);
      if ((await stat(entry)).isFile()) return entry;
    } catch {
      // Continue the PATH search and preserve the first executable symlink.
    }
  }
  // Desktop previews can inherit a PATH without Homebrew. Only reuse an
  // unversioned alias if it points at the Node executable already in use.
  const running = await realpath(process.execPath).catch(() => null);
  if (running) {
    for (const entry of ['/opt/homebrew/bin/node', '/usr/local/bin/node']) {
      if (await realpath(entry).catch(() => null) === running) return entry;
    }
  }
  return process.execPath;
}

/** @param {{project:string,port?:number,env?:NodeJS.ProcessEnv,cwd?:string}} options
 * @returns {Promise<{status:'created'|'merged'|'unchanged'|'manual',path:string,snippet:string}>} */
export async function writeLaunchConfig({ project, port = 4220, env = process.env, cwd = process.cwd() }) {
  const folder = resolve(project, '.claude');
  const path = join(folder, 'launch.json');
  const script = fileURLToPath(new URL('../../scripts/ultra-ai-doc-maker.mjs', import.meta.url));
  const entry = { name: APP_ID, runtimeExecutable: await nodeEntry(env, cwd), runtimeArgs: [script, 'serve'],
    port, autoPort: true };
  const fresh = { version: '0.0.1', configurations: [entry] };
  const snippet = JSON.stringify(fresh, null, 2);
  const result = status => ({ status, path, snippet });
  let config;
  let info;
  try {
    const parent = await lstat(folder);
    if (!parent.isDirectory()) return result('manual');
    info = await lstat(path);
    if (!info.isFile() || info.nlink !== 1) return result('manual');
    try {
      config = JSON.parse(await readFile(path, 'utf8'));
    } catch {
      return result('manual');
    }
    if (!Array.isArray(config?.configurations)) return result('manual');
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  if (config) {
    const previous = JSON.stringify(config);
    const existing = config.configurations.find(item => item?.name === APP_ID);
    if (existing) Object.assign(existing, entry);
    else config.configurations.push(entry);
    if (JSON.stringify(config) === previous) return result('unchanged');
  }
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const temporary = join(folder, APP_ID + '-' + randomUUID() + '.tmp');
  await writeFile(temporary, JSON.stringify(config ?? fresh, null, 2) + '\n',
    { flag: 'wx', mode: info ? info.mode & 0o777 : 0o600 });
  try {
    const current = await lstat(path).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (current?.ino !== info?.ino || current?.ctimeMs !== info?.ctimeMs || !(await lstat(folder)).isDirectory()) {
      await unlink(temporary);
      return result('manual');
    }
    await rename(temporary, path);
  } catch (error) {
    await unlink(temporary);
    throw error;
  }
  return result(config ? 'merged' : 'created');
}
