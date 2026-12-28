import { EngineError } from './common.mjs';

/** @param {import('./common.mjs').Context} context @returns {import('./common.mjs').Engine} */
export function createHostEngine(context) {
  return {
    name: 'host',
    async start() {},
    async generate() { throw new EngineError('unsupported'); },
    async stop() {}
  };
}
