/** Generate verdict lines for the controlled test documents only. */
export function verdicts(reviews, decide = () => ({ say: 'drop', lost: null, why: '꾸밈말만 빠집니다.' })) {
  const lines = [];
  for (const { key, portion, pairs } of reviews) {
    for (const item of pairs) {
      const verdict = decide(item);
      if (verdict) lines.push({ t: 'verdict', pair: item.pair, ...verdict });
    }
    lines.push({ t: 'done', portion, pairs: pairs.length, key });
  }
  return lines.map(row => JSON.stringify(row)).join('\n') + '\n';
}

export async function reviewEdit(doc, lines, decide) {
  try {
    return await doc.edit(lines);
  } catch (error) {
    if (error.code !== 'confirm-needed') throw error;
    return doc.confirm(verdicts(error.detail.reviews, decide));
  }
}

/** A controlled writer with no subprocess or external service. */
export function writer(lines, edit, write, judge) {
  const calls = [];
  return {
    name: 'mock', calls,
    async start() {},
    async stop() { calls.push('stop'); },
    async write(input, accept, signal) {
      calls.push('write');
      if (write) return write(input, accept, signal);
      for (let i = 0; i < lines.length; i += 7) accept(lines.slice(i, i + 7));
    },
    async edit(input, accept, signal) {
      calls.push('edit');
      return edit(input, accept, signal);
    },
    async judge(input, accept, signal) {
      calls.push('judge');
      if (judge) return judge(input, accept, signal);
      accept(verdicts([input]));
    },
  };
}

export function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}
