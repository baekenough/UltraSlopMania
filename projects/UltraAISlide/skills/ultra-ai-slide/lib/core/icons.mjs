import { ICONS } from '../../vendor/lucide/icons.mjs';

export const ICON_NAMES = Object.keys(ICONS).sort();
const aliases = {
  home: 'house', 'alert-circle': 'circle-alert', 'check-circle': 'circle-check',
  'check-circle-2': 'circle-check-big circle-check', 'x-circle': 'circle-x',
  'help-circle': 'circle-question-mark circle-help info', 'alert-triangle': 'triangle-alert',
  'bar-chart': 'chart-column chart-bar chart-no-axes-column chart-line trending-up',
  'bar-chart-2': 'chart-no-axes-column chart-column chart-line', 'bar-chart-3': 'chart-column chart-line',
  'line-chart': 'chart-line trending-up', 'pie-chart': 'chart-pie', 'edit-3': 'pen-line pencil',
  edit: 'square-pen pencil', 'check-square': 'square-check check', 'file-check': 'clipboard-check',
  'more-horizontal': 'ellipsis', 'more-vertical': 'ellipsis-vertical', 'user-2': 'user-round user',
  'message-circle-question': 'message-circle-question-mark message-circle',
  'arrow-right-circle': 'circle-arrow-right arrow-right', 'trash': 'trash-2', 'tool': 'wrench',
  'dollar-sign': 'circle-dollar-sign coins', 'clock-3': 'clock', 'zap-off': 'zap',
  'calendar-days': 'calendar', people: 'users', person: 'user', chat: 'message-circle',
  warning: 'triangle-alert circle-alert', time: 'clock', money: 'coins', document: 'file-text',
  building: 'building-2 house', graph: 'chart-line', 'map-pin': 'map', 'send-horizontal': 'send'
};

/** @param {string} name @returns {{name:string, d:string}} */
export function resolveIcon(name) {
  const key = typeof name === 'string' ? name.trim().replace(/([a-z])([A-Z])/g, '$1-$2')
    .toLowerCase().replace(/^lucide[-:]/, '').replace(/[_ ]+/g, '-') : '';
  const options = Object.hasOwn(aliases, key) ? aliases[key].split(' ') : [];
  const resolved = [key, ...options].find(id => Object.hasOwn(ICONS, id)) ?? 'circle';
  return { name: resolved, d: ICONS[resolved] };
}
