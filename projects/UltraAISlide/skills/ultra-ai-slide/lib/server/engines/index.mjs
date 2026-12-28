import { createClaudeEngine } from './claude.mjs';
import { createCodexEngine } from './codex.mjs';
import { createHostEngine } from './host.mjs';
import { createMockEngine } from './mock.mjs';
import { locateBinary } from './locate.mjs';

const factories = { claude: createClaudeEngine, codex: createCodexEngine, host: createHostEngine, mock: createMockEngine };

/** @param {string} requested @param {{env:Record<string,string|undefined>}} context
 * @returns {Promise<import('./common.mjs').Engine['name']>} */
export async function resolveEngineName(requested, { env }) {
  const name = requested === 'auto' ? env.UAS_ENGINE : requested;
  if (Object.hasOwn(factories, name)) return name;
  if (env.CLAUDECODE || env.CLAUDE_CODE_CHILD_SESSION || env.CLAUDE_CODE_ENTRYPOINT) return 'claude';
  if (env.CODEX_THREAD_ID || env.CODEX_SANDBOX || env.CODEX_INTERNAL_ORIGINATOR_OVERRIDE) return 'codex';
  for (const tool of (env.UAS_ENGINE_ORDER || 'claude,codex').split(',').map(s => s.trim())) {
    if (tool === 'host') return 'host';
    if (['claude', 'codex'].includes(tool) && await locateBinary(tool, { env })) return tool;
  }
  return 'host';
}

/** @param {import('./common.mjs').Engine['name']} name @param {import('./common.mjs').Context} context
 * @returns {import('./common.mjs').Engine} */
export function createEngine(name, context) {
  return factories[name](context);
}
