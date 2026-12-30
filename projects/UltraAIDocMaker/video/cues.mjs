// One clock for picture and sound: 120 beats per minute, one beat is 0.5 s.
export const fps = 60;
export const duration = 46;
export const cuts = {
  type: 0.5, enter: 3, page: 3.5, pour: 4, table: 7.6, done: 12,
  burst: 14.5, wall: 20.5, style: 22, strike: 23.5, plain: 24.75, checks: 26.5,
  check1: 27.25, check2: 28.25, check3: 29.25, blank: 31, blank1: 32, blank2: 32.75, blank3: 33.5,
  files: 35.5, split: 36.75, names: 39, name1: 39.5, name2: 40, name3: 40.5, end: 42,
};
export const request = '가온시민회관 휴관을 해든군에 알리는 공문 써 줘';
/** Time of each key of the request. */
export const keys = [...request].map((_, i) => cuts.type + i * (2.2 / request.length));
/** The five pages of the burst: start and length. */
export const burst = [0, 1, 2, 3, 4].map(i => ({ at: 15 + i * 0.62, len: 2.7 }));
