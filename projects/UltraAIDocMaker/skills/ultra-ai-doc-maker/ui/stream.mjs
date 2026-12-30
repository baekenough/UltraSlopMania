/**
 * Keep a partial line between chunks. CR ends a line immediately and a following
 * LF is swallowed even if the two characters arrive in separate buffers.
 * @param {(event:string, message:{data:string,lastEventId:string})=>void} receive
 */
export function eventParser(receive) {
  const decoder = new TextDecoder();
  let line = '';
  let skipLF = false;
  let id = '';
  let kind = '';
  let data = [];

  function consume(value) {
    if (!value) {
      if (data.length) receive(kind || 'message', { data: data.join('\n'), lastEventId: id });
      kind = '';
      data = [];
      return;
    }
    if (value.startsWith(':')) return;
    const colon = value.indexOf(':');
    const field = colon < 0 ? value : value.slice(0, colon);
    const rest = colon < 0 ? '' : value.slice(colon + 1).replace(/^ /, '');
    if (field === 'event') kind = rest;
    if (field === 'data') data.push(rest);
    if (field === 'id' && !rest.includes('\0')) id = rest;
  }

  return function feed(bytes) {
    const text = decoder.decode(bytes, { stream: true });
    let start = 0;
    for (let i = 0; i < text.length; i++) {
      const char = text[i];
      if (skipLF) {
        skipLF = false;
        if (char === '\n') {
          start = i + 1;
          continue;
        }
      }
      if (char !== '\r' && char !== '\n') continue;
      consume(line + text.slice(start, i));
      line = '';
      start = i + 1;
      skipLF = char === '\r';
    }
    line += text.slice(start);
  };
}

/** @param {ReadableStream<Uint8Array>} stream @param {AbortSignal} signal @param {Function} receive */
export async function readEvents(stream, signal, receive) {
  const reader = stream.getReader();
  const feed = eventParser(receive);
  const cancel = () => reader.cancel().catch(() => {});
  signal.addEventListener('abort', cancel, { once: true });
  try {
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (done || signal.aborted) break;
      feed(value);
    }
  } finally {
    signal.removeEventListener('abort', cancel);
    reader.releaseLock();
  }
}
