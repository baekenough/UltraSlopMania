// Adapted from UltraAISlide lib/server/http.mjs.
function frame(type, data, id) {
  return (id ? 'id: ' + id + '\n' : '') + 'event: ' + type + '\ndata: ' + JSON.stringify(data) + '\n\n';
}

// Only a reconnect can enqueue a burst. Give it a bounded chance to drain.
function subscribe(res, clients, clock) {
  let timer;
  let backlog = [];
  let bytes = 0;
  function drop() {
    if (!clients.delete(client)) return;
    clock.clearTimeout(timer);
    backlog = [];
    if (timer && res.destroy) res.destroy();
    else if (!res.destroyed && !res.writableEnded) res.end();
  }
  function drain() {
    clock.clearTimeout(timer);
    timer = null;
    const queue = backlog;
    backlog = [];
    bytes = 0;
    for (const item of queue) client.write(item);
  }
  const client = {
    drop,
    write(item) {
      if (!clients.has(client)) return;
      if (timer) {
        bytes += Buffer.byteLength(item);
        if (bytes > 2 * 1024 * 1024) return drop();
        backlog.push(item);
        return;
      }
      try {
        if (res.write(item) === false) {
          timer = clock.setTimeout(drop, 3000);
          res.once('drain', drain);
        }
      } catch {
        drop();
      }
    }
  };
  clients.add(client);
  res.once('finish', () => {
    clients.delete(client);
    clock.clearTimeout(timer);
    backlog = [];
  });
  res.on('close', drop);
  res.on('error', drop);
  return client;
}


// A reconnect needs the current document state plus a bounded tail of changes.
// Superseding a state frame never changes the sequence number seen by live clients.
function replayBuffer() {
  const latest = new Map();
  const changes = new Map();
  let bytes = 0;

  function remember(type, seq, message) {
    const item = { seq, message };
    if (type !== 'line') latest.set(type, item);
    if (type === 'doc.done') {
      latest.delete('doc.error');
      latest.delete('doc.cancelled');
    }
    if (type !== 'line' && type !== 'doc.start') return;
    // Keep intermediate title updates for short disconnects. The most recent
    // header also survives eviction through latest, even during a long draft.
    const size = Buffer.byteLength(message);
    changes.set(seq, { ...item, size });
    bytes += size;
    while (changes.size > 1024 || bytes > 2 * 1024 * 1024) {
      const oldest = changes.values().next().value;
      bytes -= oldest.size;
      changes.delete(oldest.seq);
    }
  }

  function after(seq) {
    const items = new Map(changes);
    for (const item of latest.values()) items.set(item.seq, item);
    return [...items.values()].filter(item => item.seq > seq).sort((a, b) => a.seq - b.seq);
  }

  return { remember, after };
}

/** @param {Function} hello @param {{setTimeout:Function,clearTimeout:Function}} clock */
export function createEvents(hello, clock = globalThis) {
  const clients = new Set();
  let id;
  let seq = 0;
  let replay = replayBuffer();
  let timer;

  function broadcast(message) {
    for (const client of clients) client.write(message);
  }

  function ping() {
    broadcast(': ping\n\n');
    timer = clock.setTimeout(ping, 15000);
    timer?.unref?.();
  }

  function emit(type, data) {
    // The same document can announce its title after writing has started.
    if (type === 'doc.start' && id !== data.id) {
      id = data.id;
      seq = 0;
      replay = replayBuffer();
    }
    const message = frame(type, data, id + ':' + ++seq);
    replay.remember(type, seq, message);
    broadcast(message);
  }

  function open(req, res) {
    if (clients.size >= 16) return false;
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', Connection: 'keep-alive' });
    const client = subscribe(res, clients, clock);
    client.write(frame('hello', hello(seq)));
    const match = /^([\w-]+):(\d+)$/.exec(req.headers['last-event-id'] ?? '');
    const last = match && match[1] === id ? Number(match[2]) : 0;
    const after = last > seq ? 0 : last;
    for (const item of replay.after(after)) client.write(item.message);
    return true;
  }

  ping();
  return {
    emit, open,
    update: () => broadcast(frame('hello', hello(seq))),
    close() {
      clock.clearTimeout(timer);
      for (const client of clients) client.drop();
      replay = replayBuffer();
    },
  };
}
