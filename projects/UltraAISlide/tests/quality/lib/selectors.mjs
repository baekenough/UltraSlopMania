// The only place that knows the product's DOM. Names copied from lib/deck/build-html.mjs,
// lib/core/render.mjs, lib/deck/player.client.js and ui/index.html on 2026-12-28.
// A selector that matches nothing makes the check fail; it never passes silently.
export const DECK = {
  page: '#stage .page', active: '#stage .page.active', el: '.uas-el', data: '#uas-deck',
  overview: '#overview', card: '#grid [data-slide]', black: '#black', help: '#help', notice: '#notice',
  chrome: ['#controls', '#counter', '#progress', '#overview', '#help', '#presenter', '#notice', '#digits', '#black'],
  presenter: '#presenter', position: '#position', now: '#now', next: '#next', notes: '#notes', timer: '#timer', connection: '#connection',
};
export const UI = {
  topic: '#topic', count: '#count', create: '#create', start: '#start', workspace: '#workspace', card: '#cards .card',
  picture: '.picture', el: '.uas-el', pointers: '#pointers', timer: '#timer', status: '#status', actions: '#actions', error: '#error', edit: '#edit',
};
