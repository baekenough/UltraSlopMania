import { fixture } from './fixtures.mjs';

const [mode, length] = location.hash.slice(1).split('-');
const count = Math.max(3, Math.min(20, Number(length) || 10));
let stream;
let sequence = 0;
let active;

function play(name, size, topic) {
  const records = fixture(name, size);
  const id = 'preview-' + (++sequence);
  active = id;
  for (const { at, event } of records) {
    if (event.type === 'run.start' && topic) event.topic = topic;
    if (event.runId) event.runId = id;
    if (event.run) event.run.id = id;
    const delay = at + (name === 'restored' || event.type === 'hello' && at === 0 ? 0 : 450);
    setTimeout(() => {
      if (id !== active) return;
      if (event.type === 'reconnecting') stream.onerror();
      else stream.send(event);
    }, delay);
  }
}

window.EventSource = class extends EventTarget {
  static CLOSED = 2;
  constructor() {
    super();
    stream = this;
    if (mode === 'start') setTimeout(() => this.send(fixture('normal')[0].event), 0);
    else play(mode || 'normal', count);
  }
  send(event) {
    this.dispatchEvent(new MessageEvent(event.type, {
      data: JSON.stringify(event), lastEventId: event.seq ? event.runId + ':' + event.seq : '',
    }));
  }
};
window.fetch = async (path, options) => {
  if (path.endsWith('/cancel')) {
    stream.send({ type: 'run.cancelled', runId: active, t: 0 });
    active = null;
    return { ok: true };
  }
  const { topic, count } = JSON.parse(options.body);
  play('normal', count, topic);
  return { ok: true };
};
document.addEventListener('click', event => {
  if (event.target.closest('a')) event.preventDefault();
});
window.addEventListener('hashchange', () => location.reload());
