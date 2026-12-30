import { readFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { loadDependency, versions } from './runtime.mjs';

const dir = process.env.UADM_RUNTIME_DIR;
const required = {
  kordoc: ['markdownToHwpx', 'convertToHwpx', 'validateHwpx', 'lintGongmunText'],
  '@rhwp/core': ['default', 'HwpDocument'],
  docx: ['Document', 'Packer', 'Paragraph'],
  jszip: ['loadAsync'],
  '@xmldom/xmldom': ['DOMParser', 'XMLSerializer'],
};

for (const [i, name] of Object.keys(versions).entries()) {
  writeSync(3, 'start ' + i + '\n');
  try {
    const module = await loadDependency(name, dir);
    if (!required[name].every(key => typeof module[key] === 'function')) throw new Error();
    if (name === '@rhwp/core') {
      const wasm = readFileSync(join(dir, 'node_modules', name, 'rhwp_bg.wasm'));
      await module.default({ module_or_path: wasm });
    }
  } catch {
    writeSync(3, 'fail ' + i + '\n');
  }
}
writeSync(3, 'done\n');
