// Adapted from UltraAISlide tests/integration/install/fault.mjs.
// Preloaded into the installer by the tests. Makes one file system call fail, or runs a side effect
// after it. FAULT is JSON:
//   fn     name of the node:fs function to wrap, or 'plan' for the moment the plan has been printed
//   match  only count calls with an argument that contains this text
//   nth    which matching call to hit, default 1
//   code   throw an error with this code instead of making the call
//   touch  after the call, create surprise.txt in the folder 'target' (2nd argument) or 'parent' (of the 1st)
//   swap   [folder, other]: replace the folder by a link to the other one
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';

const fault = JSON.parse(process.env.FAULT);
const original = { ...fs };
let seen = 0;

function sideEffect(args) {
  if (fault.touch) {
    const folder = fault.touch === 'target' ? args[1] : path.dirname(args[0]);
    original.writeFileSync(path.join(folder, 'surprise.txt'), 'keep me');
  }
  if (fault.swap) {
    const [folder, other] = fault.swap;
    original.renameSync(folder, `${folder}.was`);
    original.symlinkSync(other, folder);
  }
}

if (fault.fn === 'plan') {
  const log = console.log;
  console.log = (...args) => {
    log(...args);
    if (String(args[0]).startsWith('할 일') && seen++ === 0) sideEffect([]);
  };
} else {
  fs[fault.fn] = (...args) => {
    const hit = args.some((arg) => String(arg).includes(fault.match ?? '')) && ++seen === (fault.nth ?? 1);
    if (hit && fault.code) {
      throw Object.assign(new Error(`${fault.code}: injected`), { code: fault.code, path: String(args[0]) });
    }
    const result = original[fault.fn](...args);
    if (hit) sideEffect(args);
    return result;
  };
  syncBuiltinESMExports();
}
