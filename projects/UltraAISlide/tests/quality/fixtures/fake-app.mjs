// A tiny stand-in for the product: same command line, element ids and events. QA_DEFECT adds one fault, QA_SPEED scales time.
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
import { makeDeck, makeSpec } from './make-deck.mjs';
const { values: v } = parseArgs({ allowPositionals: true, strict: false, options: { port: { type: 'string' }, engine: { type: 'string' }, 'data-dir': { type: 'string' }, 'idle-exit': { type: 'string' } } });
const d = process.env.QA_DEFECT ?? '', speed = Number(process.env.QA_SPEED ?? 1), is = x => d === x;
if (is('no-start')) { console.error('fixture refuses'); process.exit(3); }
const clients = new Set();
const send = (type, data) => { for (const c of clients) c.write(`event: ${type}\nid: r:${++seq}\ndata: ${JSON.stringify({ runId: 'r', t: 0, ...data })}\n\n`); };
let seq = 0;
const later = (ms, f) => setTimeout(f, ms * speed);
let edited = false;
const NEW = '화분을 창가로 옮깁니다';
const words = ['화분은 빛을 좋아합니다', '물은 마른 뒤에 줍니다', '잎이 처지면 흙을 봅니다', '봄에 한 번 옮깁니다'];
const title = n => words[n % 4] + ' ' + n;
const el = (n, k) => ({ id: 'e' + k, lines: [{ runs: [{ text: k ? `항목 ${k}` : title(n) }] }], k });
function start(count) {
  send('run.start', { count });
  let at = is('slow-first-text') ? 1300 : 350;
  for (let n = 1; n <= count; n++) {
    later(at, () => send('outline.partial', { n, title: title(n).slice(0, 4) }));
    later(at + 90, () => { send('outline.line', { n, title: title(n) }); send('slide.start', { n, attempt: 1 }); });
    const base = at + 200 + (is('straggler-still') && n === count ? 1700 : 0);
    if (is('missing-slide') && n === 2) { at += 200; continue; }
    if (is('run-error') && n === 3) { later(base, () => send('run.error', { code: 'failed', message: '실패했습니다.' })); return; }
    for (let k = 0; k < 4; k++) later(base + k * 160, () => send('slide.patch', { n, els: [el(n, k)] }));
    later(base + 700, () => send('slide.done', { n, fallback: is('fallback') && n === 2, scene: { elements: [0, 1, 2, 3].map(k => el(n, k)) } }));
    at += 200;
  }
  const end = at + 720 + (is('straggler-still') ? 1700 : 0);
  if (!v['no-edit'] || is('ignores-no-edit')) if (!is('edit-missing')) {
    later(end + 1, () => send('edit.start', {}));
    if (!is('edit-never-ends')) later(end + 1800, () => { edited = !is('edit-not-in-file'); send('edit.done', { slides: [{ n: 1, why: 'unclear', title: NEW, scene: { elements: [] } }] }); });
  }
  later(at + 720 + (is('straggler-still') ? 1700 : 0), () => send('run.done', { count: is('missing-slide') ? count : count, elapsedMs: 1, fallbacks: [], urls: { html: '/d.html', pptx: '/d.pptx', spec: '/d.ndjson' } }));
}
const page = `<!doctype html><meta charset="utf-8"><title>fixture</title><link rel="icon" href="data:,"><style>
body{margin:0;background:#0b0c10;color:#eee;font:18px sans-serif}[hidden]{display:none!important}:focus-visible{outline:${is('no-focus-ring') ? 'none' : '4px solid #5cf2c0'}}#topic,#create,#count{font-size:20px;border:0;${is('no-focus-ring') ? 'outline:none!important' : ''}}
#workspace header{height:60px;display:flex;gap:30px;padding:10px 40px}#cards{position:absolute;left:40px;top:90px;display:grid;grid-template-columns:repeat(4,330px);gap:26px 12px}.card{height:186px;background:#1b1d24;position:relative;overflow:hidden}
.picture svg{width:100%;height:100%;position:absolute}.draft{position:absolute;left:14px;top:60px}#pointers span{position:absolute;left:0;top:0;background:#d73c2e;color:#fff;font-size:13px;padding:2px 6px;height:18px;line-height:18px}#pointers i{position:absolute;width:12px;height:12px;background:#fff;border-radius:6px}</style>
<section id="start"><form id="form"><textarea id="topic"></textarea><select id="count">${Array.from({ length: 18 }, (_, i) => `<option value="${i + 3}">${i + 3}장</option>`).join('')}</select><button id="create">만들기</button></form></section>
<section id="workspace" hidden><header><span id="status"></span><span id="timer"></span><span id="edit"></span></header><div id="cards"></div><div id="pointers"></div><nav id="actions" hidden style="position:absolute;bottom:20px;left:40px">받기</nav></section>
<script>const d=${JSON.stringify(d)},is=x=>d===x,$=i=>document.getElementById(i);let t0=0,on=false,cards=[],last=0,total=0,slow=0,held=0;
if(is('console-error'))console.error('fixture');
$('form').onsubmit=e=>{e.preventDefault();if(is('dead-button'))return;t0=performance.now();fetch('/api/runs',{method:'POST',body:$('count').value})};
const es=new EventSource('/api/events'),on2=(t,f)=>es.addEventListener(t,e=>f(JSON.parse(e.data)));
on2('run.start',x=>{$('start').hidden=true;$('workspace').hidden=false;on=true;total=x.count;$('status').textContent='목차 짜는 중';for(let i=0;i<x.count;i++){const c=document.createElement('div');c.className='card';c.innerHTML='<div class="picture"><svg viewBox="0 0 1280 720"></svg></div><div class="draft"></div>';$('cards').append(c);cards.push(c)}if(!is('slow-first-text'))cards[0].lastChild.textContent=$('topic').value.slice(0,20);
 for(let i=0;i<2;i++){$('pointers').append(document.createElement('i'));if(!is('no-labels'))$('pointers').append(Object.assign(document.createElement('span'),{textContent:'표지'}))}});
const text=x=>x.lines[0].runs[0].text;
on2('outline.line',x=>{if(!is('slow-first-text'))cards[x.n-1].lastChild.textContent=x.title;last=x.n});
on2('outline.partial',x=>{if(!is('slow-first-text'))cards[x.n-1].lastChild.textContent=x.title});
const add=(n,e)=>{const svg=cards[n-1].querySelector('svg');cards[n-1].lastChild.textContent='';if(svg.querySelector('[data-id='+e.id+']'))return;svg.insertAdjacentHTML('beforeend','<g class="uas-el" data-id="'+e.id+'"><text x="60" y="'+(150+e.k*120)+'" font-size="70" fill="#fff">'+text(e)+'</text></g>')};
const lag=(x,f)=>is('screen-lags')&&x.n===total?setTimeout(f,900):f();on2('slide.patch',x=>lag(x,()=>x.els.forEach(e=>add(x.n,e))));on2('slide.done',x=>lag(x,()=>{x.scene.elements.forEach(e=>add(x.n,e));last=x.n}));
let end=0;on2('run.done',()=>setTimeout(()=>{end=performance.now();$('actions').hidden=false;$('status').textContent=total+'장 완성';if(is('external'))new Image().src='https://example.invalid/x.png'},20));
on2('edit.start',()=>{$('edit').textContent='문장을 다듬고 있습니다'});on2('edit.done',x=>{if(is('edit-changes-timer'))end+=3000;if(is('edit-not-shown'))return;$('edit').textContent='1장을 다듬었습니다';cards[x.slides[0].n-1].querySelector('text').textContent=x.slides[0].title;if(is('edit-touches-others'))cards[2].querySelector('text').textContent='다른 문장'});
(function f(){requestAnimationFrame(f);if(!on)return;const now=end||performance.now(),s=(now-t0)/1000*(is('fake-timer')?.8:1);$('timer').textContent=Math.floor(s/60)+':'+String((s%60).toFixed(1)).padStart(4,'0');
 if(end){$('pointers').replaceChildren();return}if(is('straggler-still')&&last>=total-1&&last<total||is('straggler-still')&&cards[total-2]?.querySelectorAll('g').length===4&&cards[total-1].querySelectorAll('g').length===0)return;
 const drift=Math.sin(now/200)*8;[...$('pointers').children].forEach((p,i)=>{const c=cards[Math.min(i>>1,cards.length-1)].getBoundingClientRect();const y=p.tagName==='SPAN'?(is('label-on-text')?c.top+c.height*.2:c.bottom+1):c.bottom-30;p.style.transform='translate('+(c.left+(p.tagName==='SPAN'?30:200)+drift)+'px,'+y+'px)'})})();
</script>`;
const server = createServer((q, r) => {
  if (q.url === '/api/events') { r.writeHead(200, { 'content-type': 'text/event-stream' }); clients.add(r); q.on('close', () => clients.delete(r)); r.write(`event: hello\ndata: ${JSON.stringify({ engine: v.engine })}\n\n`); return; }
  if (q.url === '/api/runs') { let b = ''; q.on('data', c => b += c); q.on('end', () => { r.writeHead(202).end('{}'); start(Number(b)); }); return; }
  if (q.url === '/') return r.writeHead(200, { 'content-type': 'text/html' }).end(page);
  if (q.url === '/d.html') return r.writeHead(200, edited || v['no-edit'] ? {} : { 'x-uas-editing': '1' }).end(makeDeck());
  if (q.url === '/d.ndjson') return r.writeHead(200, edited || v['no-edit'] ? {} : { 'x-uas-editing': '1' }).end(edited ? makeSpec().replaceAll('책상 위 화분은 물보다 빛이 먼저입니다', NEW) : makeSpec());
  if (q.url === '/d.pptx') return r.writeHead(200, edited || v['no-edit'] ? {} : { 'x-uas-editing': '1' }).end('fixture');
  r.writeHead(404).end();
});
if (is('orphan')) spawn(process.execPath, ['-e', 'setTimeout(()=>{},60000)'], { stdio: 'ignore' }).unref();
server.listen(Number(v.port), '127.0.0.1', () => console.log(JSON.stringify({ event: 'ready', url: `http://127.0.0.1:${v.port}/`, port: +v.port, engine: is('other-engine') ? 'host' : v.engine })));
process.on('SIGTERM', () => { if (!is('ignores-stop')) process.exit(0); });
