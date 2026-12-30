// One reviewed address, one file. Callers name their own limits and errors, so
// that a form and a picture can share the protections without sharing texts.

import { DocError } from '../core/types.mjs';

const redirects = new Set([301, 302, 303, 307, 308]);

/**
 * @typedef {'address'|'redirect'|'status'|'type'|'offline'|'failed'} Reason
 * @typedef {Object} Options
 * @property {typeof fetch} request
 * @property {number} maxBytes
 * @property {number} timeout milliseconds for all requests together
 * @property {(reason:Reason)=>Error} failure
 * @property {()=>Error} tooLarge
 * @property {string[]} [types] allowed media types; without it the type is not looked at
 */

/** @param {string} raw @param {URL|undefined} base @param {(reason:Reason)=>Error} failure */
export function safeUrl(raw, base, failure) {
  // URL normalizes explicit :443 and empty credentials away. Check the raw
  // authority as well, including a network-path reference in a redirect.
  const value = raw.trim();
  if (/^[a-z]+:/i.test(value) && !/^https:\/\//i.test(value)) throw failure('address');
  const authority = /^(?:[a-z]+:)?\/\/([^/?#]*)/i.exec(value)?.[1];
  if (/[\\\t\r\n]/.test(value) || (authority !== undefined && (!authority || /[:@]/.test(authority)))) {
    throw failure('address');
  }
  const url = new URL(value, base);
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      (base && url.hostname !== base.hostname)) throw failure('address');
  return url;
}

async function readResponse(response, signal, { maxBytes, failure, tooLarge }) {
  const reader = response.body?.getReader();
  if (!reader) throw failure('status');
  const chunks = [];
  let length = 0;
  try {
    if (Number(response.headers.get('content-length')) > maxBytes) throw tooLarge();
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maxBytes) throw tooLarge();
      chunks.push(value);
    }
    return Buffer.concat(chunks, length);
  } finally {
    await reader.cancel().catch(() => {});
  }
}

const noNetwork = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH', 'ENETDOWN', 'EHOSTUNREACH']);

function allowedType(response, types) {
  if (!types) return true;
  const type = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  return types.includes(type);
}

/**
 * Follows at most three redirects, only by https and only on the same host.
 * @param {string} address @param {Options} options @returns {Promise<Buffer>}
 */
export async function download(address, options) {
  const { request, timeout, types, failure, tooLarge } = options;
  const signal = AbortSignal.timeout(timeout);
  // Preserve form DocErrors, including errors from an injected transport.
  const known = new Set();
  function own(create) {
    return value => {
      const error = create(value);
      known.add(error);
      return error;
    };
  }
  const limits = { ...options, failure: own(failure), tooLarge: own(tooLarge) };
  try {
    let url = safeUrl(address, undefined, limits.failure);
    for (let hop = 0; hop <= 3; hop++) {
      const response = await request(url.href, { redirect: 'manual', signal, credentials: 'omit' });
      if (redirects.has(response.status)) {
        await response.body?.cancel();
        const next = response.headers.get('location');
        if (!next) throw limits.failure('redirect');
        url = safeUrl(next, url, limits.failure);
        continue;
      }
      const usable = response.status === 200 && !response.redirected;
      if (!usable || !allowedType(response, types)) {
        await response.body?.cancel();
        throw limits.failure(usable ? 'type' : 'status');
      }
      return await readResponse(response, signal, limits);
    }
  } catch (error) {
    if (known.has(error) || (!types && error instanceof DocError)) throw error;
    throw failure(noNetwork.has(error?.cause?.code ?? error?.code) ? 'offline' : 'failed');
  }
  throw failure('redirect');
}
