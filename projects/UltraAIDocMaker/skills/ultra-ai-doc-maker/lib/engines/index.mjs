// Adapted from UltraAISlide lib/server/engines/index.mjs.
import { createClaudeEngine } from './claude.mjs';
import { createCodexEngine } from './codex.mjs';
import { createMockEngine } from './mock.mjs';
import { locateBinary } from './locate.mjs';
import { DocError } from '../core/types.mjs';

const factories = { claude: createClaudeEngine, codex: createCodexEngine, mock: createMockEngine };

/** @param {string} requested @param {{env:Record<string,string|undefined>}} context */
export async function resolveEngineName(requested, { env }) {
  const name = requested === 'auto' ? env.UADM_ENGINE : requested;
  if (name === 'host' || Object.hasOwn(factories, name)) return name;
  if (name && name !== 'auto') throw new DocError('usage', '엔진 이름을 확인해 주십시오.');
  if (env.CLAUDECODE || env.CLAUDE_CODE_CHILD_SESSION || env.CLAUDE_CODE_ENTRYPOINT) return 'claude';
  if (env.CODEX_THREAD_ID || env.CODEX_SANDBOX || env.CODEX_INTERNAL_ORIGINATOR_OVERRIDE) return 'codex';
  for (const candidate of (env.UADM_ENGINE_ORDER || 'claude,codex').split(',')) {
    const tool = candidate.trim();
    if (tool === 'host') return tool;
    if ((tool === 'claude' || tool === 'codex') && await locateBinary(tool, { env })) return tool;
  }
  return 'host';
}

/** @param {import('./common.mjs').Engine['name']} name
 * @param {import('./common.mjs').Context} context
 * @returns {import('./common.mjs').Engine} */
export function createEngine(name, context = { env: process.env }) {
  if (!Object.hasOwn(factories, name)) throw new DocError('usage', '작성 엔진 이름을 확인해 주십시오.');
  return factories[name](context);
}
