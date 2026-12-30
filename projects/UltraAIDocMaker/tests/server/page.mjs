import { createApi, decode } from '../../skills/ultra-ai-doc-maker/ui/api.mjs';
import { eventParser } from '../../skills/ultra-ai-doc-maker/ui/stream.mjs';
import { initialState, reduce } from '../../skills/ultra-ai-doc-maker/ui/state.mjs';
import { call, page } from './helpers.mjs';

// Exercise the page modules against the in-memory handler without opening a socket.
export async function pageClient(server, observe) {
  const api = createApi(async (path, options) => {
    const headers = { ...page, ...Object.fromEntries(new Headers(options.headers)) };
    const body = options.body instanceof Blob ? Buffer.from(await options.body.arrayBuffer()) : options.body;
    const response = await call(server.app.handler, path, { ...options, body, headers });
    observe?.(path, response);
    return new Response(response.status === 204 ? null : response.bytes(), {
      status: response.status, headers: response.headers,
    });
  });
  await api.login(server.app.issueLink().code);
  return api;
}

export async function pageState(api) {
  let state = initialState();
  const feed = eventParser((kind, message) => { state = reduce(state, decode(kind, message)); });
  const replay = await api.events();
  feed(new Uint8Array(await replay.arrayBuffer()));
  return state;
}
