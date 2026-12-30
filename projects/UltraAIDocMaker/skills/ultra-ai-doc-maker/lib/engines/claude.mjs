// Adapted from UltraAISlide lib/server/engines/claude.mjs.
import { binary, blocked, failure, failureCode, jsonLine, runChild, singleWriter, timeout, wallTimer } from './common.mjs';
import { stagePrompts } from './prompts.mjs';

function toolBlock(block) {
  return /(?:^|_)tool_(?:use|result)$/.test(block?.type);
}

function toolMessage(message) {
  return Array.isArray(message?.content) && message.content.some(toolBlock);
}

// Safety metadata and a stop reason are not content blocks.
function containsTool(msg) {
  if (msg.type === 'system' && msg.subtype === 'init') {
    return [msg.tools, msg.mcp_servers].some(list => list != null && (!Array.isArray(list) || list.length));
  }
  if (/(?:^|_)tool_(?:use|progress|result)$/.test(msg.type)) return true;
  if (msg.type === 'assistant' || msg.type === 'user') return toolMessage(msg.message);
  if (msg.type !== 'stream_event') return false;
  const event = msg.event;
  if (event?.type === 'content_block_start') return toolBlock(event.content_block);
  if (event?.type === 'message_start') return toolMessage(event.message);
  return event?.delta?.type === 'input_json_delta';
}

const legacy = /unknown (?:command|option)|unrecognized (?:command|option)|unexpected argument|invalid subcommand/i;

function providerError(message, fallback, exitCode) {
  const code = failureCode(message) ?? failureCode(fallback, exitCode);
  if (code) return failure(code);
  if (typeof message === 'string' && legacy.test(message) &&
      /--(?:strict-mcp-config|safe-mode|tools|no-session-persistence)/.test(message)) {
    return failure('engine-isolation');
  }
  return failure();
}

/** @param {import('./common.mjs').IO} io */
function login({ send, finish }) {
  let loggedIn;
  let unsupported = false;
  let timer;
  return {
    start() {
      timer = wallTimer(5000, () => finish(timeout()));
      send(null, true);
    },
    line(raw) {
      // Ignore all account fields other than the boolean, including in pretty-printed output.
      const match = /"loggedIn"\s*:\s*(true|false)\b/.exec(raw);
      if (match) loggedIn = match[1] === 'true';
      if (/^\s*(?:api )?error\b/i.test(raw) && failureCode(raw) === 'network') {
        return finish(failure('network'));
      }
      if (/^\s*(?:error|unknown|unrecognized|unexpected|invalid)\b/i.test(raw) && legacy.test(raw)) {
        unsupported = true;
      }
    },
    close(code, tail) {
      if (timer.check()) return;
      if (loggedIn === undefined && (unsupported || legacy.test(tail))) return finish();
      if (!loggedIn || code !== 0) return finish(failure(failureCode(tail, code) ?? 'not-logged-in'));
      finish();
    },
    dispose() {
      timer.clear();
    },
  };
}

function diagnostic(msg) {
  if (msg.type === 'system' && msg.subtype === 'api_retry') {
    if (msg.error_status === null && Number.isInteger(msg.attempt)) {
      return msg.attempt >= 3 ? failure('network') : undefined;
    }
    const code = failureCode(msg.error_status) ?? failureCode(msg.error);
    if (code) return failure(code);
  }
  if (msg.type === 'stream_event' && msg.event?.type === 'error') return providerError(msg.event.error);
  if (msg.type === 'rate_limit_event' && msg.rate_limit_info?.status === 'rejected') return failure('limit');
  if (msg.type === 'result' && (msg.is_error || /^error/.test(msg.subtype))) {
    return providerError(msg.result, msg.errors);
  }
  if (msg.type === 'error' || (msg.type === 'assistant' && msg.error)) {
    return providerError(msg.error, msg.message);
  }
}

/** @param {import('./common.mjs').IO} io */
function answer({ send, finish }, prompt, append) {
  let seen = false;
  function deliver(text) {
    if (!text) return;
    seen = true;
    if (append(text)) finish();
  }
  return {
    start() {
      send({ type: 'user', message: { role: 'user', content: prompt } }, true);
    },
    line(raw) {
      const msg = jsonLine(raw);
      if (!msg) {
        const code = failureCode(raw);
        if (code) finish(failure(code));
        return;
      }
      if (containsTool(msg)) return finish(blocked());
      const error = diagnostic(msg);
      if (error) return finish(error);
      if (msg.type === 'stream_event') {
        const delta = msg.event?.delta;
        if (typeof delta?.text === 'string' && (!delta.type || delta.type === 'text_delta')) {
          deliver(delta.text);
        }
      } else if (msg.type === 'result') {
        if (!seen && typeof msg.result === 'string') deliver(msg.result);
        finish();
      }
    },
    close(code, tail) {
      finish(code === 0 && seen ? undefined : providerError(tail, undefined, code));
    },
  };
}

/** @param {import('./common.mjs').Context} context */
export function createClaudeEngine(context) {
  const model = context.env.UADM_CLAUDE_MODEL || 'sonnet';
  let file;
  async function start(signal) {
    file = await binary('claude', context);
    await runChild(context, 'claude', file, ['auth', 'status', '--json'], signal, login);
  }

  async function run(input, { signal, stage, append, isolate }) {
    const { system, prompt } = stagePrompts[stage](input);
    const args = [
      '-p', '--model', model, '--effort', 'low',
      '--safe-mode', '--tools', '', '--strict-mcp-config', '--no-session-persistence',
      '--system-prompt', system, '--input-format', 'stream-json', '--output-format', 'stream-json',
      '--include-partial-messages', '--verbose',
    ];
    await runChild(context, 'claude', file, args, signal, io => answer(io, prompt, append), isolate);
  }

  return singleWriter('claude', start, run);
}
