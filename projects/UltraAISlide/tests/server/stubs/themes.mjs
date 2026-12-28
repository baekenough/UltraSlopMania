export const THEME_IDS = 'harbor forest cobalt clay plum honey graphite'.split(' ');
export const THEMES = Object.fromEntries(THEME_IDS.map(id => [id, { id, hint: id }]));
export const getTheme = id => THEMES[id] ?? THEMES.harbor;
