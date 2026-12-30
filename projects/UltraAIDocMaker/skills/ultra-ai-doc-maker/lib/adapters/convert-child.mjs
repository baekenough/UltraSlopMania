import { isMainThread, Worker } from 'node:worker_threads';
import { loadDependency } from '../setup/runtime.mjs';

const rssLimit = 768 * 1024 * 1024;

// Run the conversion on a worker so synchronous parsing and decompression
// cannot block the child's monitor. RSS includes the worker and native buffers.
function supervise() {
  function checkMemory() {
    if (process.memoryUsage.rss() > rssLimit || process.resourceUsage().maxRSS * 1024 > rssLimit) {
      process.exit(8);
    }
  }
  checkMemory();
  const worker = new Worker(new URL(import.meta.url), { stdin: true, stdout: true });
  const timer = setInterval(checkMemory, 50);
  process.stdin.pipe(worker.stdin);
  worker.stdout.pipe(process.stdout);
  worker.once('error', error => process.exit(error.code === 'ERR_WORKER_OUT_OF_MEMORY' ? 8 : 9));
  worker.once('exit', code => {
    clearInterval(timer);
    checkMemory();
    process.exitCode = code;
  });
}

// Stdout is a binary channel. Only the exit code reports a failure to the parent.
async function convert() {
  const chunks = [];
  let length = 0;
  for await (const chunk of process.stdin) {
    length += chunk.length;
    if (length > 20_000_000) return 8;
    chunks.push(chunk);
  }
  const kordoc = await loadDependency('kordoc');
  const result = await kordoc.convertToHwpx(Buffer.concat(chunks, length), { engine: 'kordoc' });
  if (result.data.byteLength > 100_000_000) return 8;
  // A section over the inflater limit can otherwise become a missing section.
  if (result.partial) {
    return result.warnings.some(w => /buffer larger|압축 해제 크기 초과/i.test(w)) ? 8 : 9;
  }
  process.stdout.write(result.data);
  return 0;
}

if (isMainThread) {
  supervise();
} else {
  try {
    const code = await convert();
    if (code) process.exit(code);
  } catch (error) {
    process.exit(error.code === 'ERR_BUFFER_TOO_LARGE' ? 8 : 9);
  }
}
