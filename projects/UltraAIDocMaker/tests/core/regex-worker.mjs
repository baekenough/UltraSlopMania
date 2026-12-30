import { parentPort, workerData } from 'node:worker_threads';

// Keep the test thread free to interrupt a synchronous match on CPU time.
parentPort.on('message', ({ source, flags, size }) => {
  const pattern = new RegExp(source, flags);
  for (const input of workerData[size]) {
    pattern.lastIndex = 0;
    let previous = 0;
    while (pattern.test(input) && pattern.global) {
      if (pattern.lastIndex <= previous) throw new Error('Empty match');
      previous = pattern.lastIndex;
    }
  }
  parentPort.postMessage('done');
});
parentPort.postMessage('ready');
