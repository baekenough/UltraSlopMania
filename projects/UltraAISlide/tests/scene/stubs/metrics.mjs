const weights = [500, 700, 800];
const rows = [[32,32,250],[33,47,350],[48,57,600],[58,64,350],[65,90,650],[91,96,350],
  [97,122,540],[123,126,350],[161,255,540],[8192,8959,650],[12593,12686,860],[44032,55203,860]];
export const FONT_METRICS = {
  family: 'Pretendard Variable', version: 'test', unitsPerEm: 1000, ascent: 960, descent: 240,
  capHeight: 720, weights, missing: 1000, advances: Object.fromEntries(weights.map(weight =>
    [weight, rows.map(([a,b,w]) => [a,b,w + (weight - 500) / 20])]))
};
