/** @typedef {'cover'|'statement'|'dialog'|'flow'|'equation'|'compare'|'steps'|'timeline'|'checklist'|'closing'} Kind */
/** @typedef {'dark'|'accent'|'light'|'tint'} Tone */
/** @typedef {'harbor'|'forest'|'cobalt'|'clay'|'plum'|'honey'|'graphite'} ThemeId */
/** @typedef {{name:string, icon:string, extras:string[], cast?:'family'|'team', parent?:'father'|'mother'|'both', child?:'daughter'|'son'|'neutral'}} Art */

/** @typedef {{t:'say', who:string, side:'left'|'right', text:string}} SayItem */
/** @typedef {{t:'node', icon:string, label:string, accent:boolean}} NodeItem */
/** @typedef {{t:'term', op:string, value:string, unit:string, label:string, accent:boolean}} TermItem  op is '' on the first term */
/** @typedef {{t:'side', side:'left'|'right', title:string, icon:string, mark:'check'|'x'|'dot', accent:boolean}} SideItem */
/** @typedef {{t:'point', side:'left'|'right', text:string}} PointItem */
/** @typedef {{t:'step', icon:string, title:string, desc:string, accent?:boolean}} StepItem */
/** @typedef {{t:'moment', label:string, desc:string, icon:string, accent:boolean}} MomentItem */
/** @typedef {{t:'check', icon:string, title:string, desc:string, accent:boolean}} CheckItem */
/** @typedef {{t:'chip', icon:string, text:string, desc:string}} ChipItem  desc is '' if there is none */
/** @typedef {SayItem|NodeItem|TermItem|SideItem|PointItem|StepItem|MomentItem|CheckItem|ChipItem} Item */

/**
 * @typedef {Object} SlideSpec
 * @property {number} n              1-based
 * @property {Kind} kind
 * @property {number} variant        composition index from the deck title and earlier slides of the same kind (S10)
 * @property {Tone} tone
 * @property {'left'|'center'} [headingAlign]  derived from the locked deck title
 * @property {string} outlineTitle   plain text from the outline
 * @property {string} brief
 * @property {string} title          may contain *emphasis* and \n; equals outlineTitle until a head line arrives
 * @property {string} sub
 * @property {number} plannedItems   from head.items or the kind default, clamped to min..max
 * @property {Item[]} items          arrival order
 * @property {{father:boolean,mother:boolean,son:boolean,daughter:boolean}} [family]  derived from the locked deck title, never serialized
 * @property {Art|null} art
 * @property {string} notes
 * @property {boolean} hasHead
 * @property {boolean} complete
 * @property {boolean} fallback
 * @property {string[]} warnings
 */

/**
 * @typedef {Object} DeckSpec
 * @property {1} v
 * @property {string} title
 * @property {string} topic
 * @property {string} footer
 * @property {ThemeId} theme
 * @property {string} lang           'ko' by default
 * @property {number} count          number of slides expected
 * @property {SlideSpec[]} slides    ascending n
 * @property {Array<{code:'duplicate-title'|'unit-mismatch'|'non-numeric-result', n:number, detail:string}>} issues  soft issues of the whole deck; not written by serializeDeck
 */

/** @typedef {{type:'deck'}|{type:'outline', n:number}|{type:'slide', n:number, part:'head'|'item'|'art'|'notes', unused?:string[], unusedOmitted?:number}|{type:'end', n:number|null}|{type:'skip', reason:string, n?:number}} Change */

/** @typedef {string} Color  always '#RRGGBB' in upper case; transparency only through `opacity` */
/** @typedef {'none'|'fade'|'rise'|'grow'|'draw'|'from-left'|'from-right'} Anim */

/**
 * Fields common to all elements. x, y, w, h is the bounding box in stage units, including curve
 * control points and half the stroke width. It is used for cursors, animation and overflow checks.
 * @typedef {Object} ElementBase
 * @property {string} id        stable and unique in the slide: `${group}.${part}`, e.g. 'item-2.card'
 * @property {string} group     'bg' | 'header' | 'head' | 'art' | 'item-1' ...; animates as one unit
 * @property {string|null} container  id of the shape this element must stay inside, or null
 * @property {number} step      build step: 0 = visible on entry (headline and first item, see S5), k = revealed by the k-th click
 * @property {number} x
 * @property {number} y
 * @property {number} w
 * @property {number} h
 * @property {Anim} anim
 * @property {number} opacity   0..1
 */

/** @typedef {ElementBase & {type:'rect', rx:number, ry:number, rw:number, rh:number, radius:number, fill:Color|null, stroke:Color|null, strokeWidth:number}} RectElement
 *  rx, ry, rw, rh = left, top, width, height without stroke; radius = corner radius. */
/** @typedef {ElementBase & {type:'ellipse', cx:number, cy:number, radiusX:number, radiusY:number, fill:Color|null, stroke:Color|null, strokeWidth:number}} EllipseElement */
/** @typedef {ElementBase & {type:'line', x1:number, y1:number, x2:number, y2:number, stroke:Color, strokeWidth:number, dash:boolean, arrow:'none'|'end'}} LineElement  the arrow head is inside the bounding box */
/** @typedef {ElementBase & {type:'path', d:string, fill:Color|null, stroke:Color|null, strokeWidth:number}} PathElement
 *  d uses absolute M, L, C, Z only, in stage units, tokens separated by single spaces. */
/** @typedef {ElementBase & {type:'icon', name:string, d:string, ix:number, iy:number, size:number, stroke:Color, strokeWidth:number}} IconElement
 *  d is in the 24x24 icon space (M L C Z). Draw at translate(ix, iy) scale(size/24). strokeWidth is in icon units; caps and joins are round; no fill. */
/** @typedef {{text:string, fill:Color, weight:500|700|800}} Run */
/** @typedef {{y:number, w:number, runs:Run[]}} TextLine  y = absolute baseline; w = measured width */
/** @typedef {ElementBase & {type:'text', align:'left'|'center'|'right', size:number, lineHeight:number, tracking:number, lines:TextLine[]}} TextElement
 *  lineHeight in stage units, tracking in em. Anchor x: left = x, center = x + w/2, right = x + w. */
/** @typedef {RectElement|EllipseElement|LineElement|PathElement|IconElement|TextElement} SceneElement */

/**
 * @typedef {Object} Scene
 * @property {1} v
 * @property {number} n
 * @property {Kind} kind
 * @property {Tone} tone
 * @property {Color} bg
 * @property {string} title          plain text, for overview, aria-label and window title
 * @property {string} notes
 * @property {number} steps          highest step used by any element; 0 if none
 * @property {SceneElement[]} elements   paint order = placement order
 * @property {Array<{code:'truncated'|'uncovered', id:string, detail:string}>} issues  text that had to be cut; characters missing in the font
 */

/**
 * @typedef {Object} DeckScene
 * @property {1} v
 * @property {string} title
 * @property {string} topic
 * @property {string} footer
 * @property {string} lang
 * @property {ThemeId} theme
 * @property {Color} accent
 * @property {Color} onAccent
 * @property {Scene[]} scenes
 */

/** @typedef {{kind:Kind, tone:Tone, bg:Color, upsert:Array<{index:number, el:SceneElement}>, remove:string[]}} ScenePatch */

export {}
