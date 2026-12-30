/** @typedef {'letter'|'internal'|'report'|'plan'|'announcement'|'minutes'|'press'|'form'} DocType */
/** @typedef {'central'|'local'|'education'|'military'|'election'|'court'|'constitutional'|'assembly'|'public'|'private'} InstitutionKind */
/** @typedef {'left'|'center'|'right'} Align */
/** @typedef {{id:string, t:'heading', level:1|2, text:string}
 * | {id:string, t:'item', level:1|2|3|4|5|6|7|8, text:string}
 * | {id:string, t:'para'|'note', text:string}
 * | {id:string, t:'table', caption:string, head:string[], rows:string[][], align:Align[]}} Block */
/**
 * @typedef {Object} DocModel
 * @property {1} v
 * @property {DocType} type
 * @property {string} title
 * @property {{name:string, id:string|null, kind:InstitutionKind|null}} institution
 * @property {{id:string, values:Record<string,string|boolean|string[]>}|null} form
 * @property {{to:string[], via:string}} head
 * @property {Block[]} body
 * @property {Array<{title:string, count:number, unit:string}>} attachments
 * @property {{sender:string, zip:string, address:string, site:string, phone:string, fax:string, email:string,
 *   cooperators:string[], disclosure:{level:'public'|'partial'|'closed', reasons:number[]}|null}} foot
 * @property {{summary:string, keywords:string[]}} meta
 * @property {{date:string, dept:string, contact:string}} info
 * @property {Array<{id:string, label:string, ask:string}>} questions
 */
/** @typedef {{path:string, code:string, message:string}} Problem */
/** @typedef {{type:'accepted', id:string|null}|{type:'refused', reason:string, field:string|null}} Change */
/** @typedef {{rule:string, path:string, before:string, after:string}} Fix */
/** @typedef {{rule:string, group:'rule'|'style'|'help', severity:'error'|'warning'|'info',
 * where:{block?:string,field?:string,path?:string}, text:string, message:string,
 * suggest:string|null, source:object|null, choices?:Array<{code:InstitutionKind,label:string}>}} Finding */
/**
 * @typedef {Object} Rule
 * @property {string} id
 * @property {'rule'|'style'} group
 * @property {string} title
 * @property {'error'|'warning'|'info'} severity
 * @property {{name:string,place:string,url:string,effective:string}} source
 * @property {InstitutionKind[]} scope
 * @property {string[]} institutions
 * @property {DocType[]} types
 * @property {string|null} check
 * @property {Record<string,unknown>} params
 * @property {string[]} kordoc
 * @property {string} bad
 * @property {string} good
 * @property {boolean} fix
 * @property {boolean} [edit]
 */

export class DocError extends Error {
  /**
   * @param {keyof typeof import('./constants.mjs').EXIT_CODES} code
   * @param {string} message Safe Korean text for the user.
   * @param {unknown} [detail]
   */
  constructor(code, message, detail) {
    super(message);
    this.name = 'DocError';
    this.code = code;
    if (detail !== undefined) this.detail = detail;
  }
}
