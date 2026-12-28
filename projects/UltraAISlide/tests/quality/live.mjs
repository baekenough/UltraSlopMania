#!/usr/bin/env node
import { args, outDir, tool } from './lib/common.mjs';
import { liveRun } from './lib/live-run.mjs';
const usage = `node live.mjs [--engine mock|claude|codex] [--topic T1|"..."] [--count N] [--keyboard] [--out dir] [--app script]
Writes sheet_NN.png (4 frames per second, 3x3), run.mp4, stills, deck.html, deck.pptx, deck.ndjson and result.json.`;
await tool('live', usage, async () => {
  const { values: v } = args({ engine: 'string', topic: 'string', count: 'string', keyboard: 'boolean', app: 'string', limit: 'string' });
  return liveRun({ app: v.app, engine: v.engine ?? 'mock', topic: v.topic ?? 'T1', count: v.count, keyboard: v.keyboard, out: outDir(v.out, 'live'), limit: v.limit ? Number(v.limit) : undefined });
});
