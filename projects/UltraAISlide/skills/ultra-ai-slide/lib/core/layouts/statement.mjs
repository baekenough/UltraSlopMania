import { hero } from './cover.mjs';

/** @param {import('./shared.mjs').Canvas} c @param {import('../types.mjs').SlideSpec} slide */
export function statement(c, slide) {
  const leadingImage = slide.variant % 2 === 1;
  hero(c, slide, { size: 96, leftArt: leadingImage, image: 450 });
}
