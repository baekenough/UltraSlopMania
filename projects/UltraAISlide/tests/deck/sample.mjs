import { writeFile } from 'node:fs/promises';
import { buildDeckHtml } from '../../skills/ultra-ai-slide/lib/deck/build-html.mjs';
import { fixture } from './fixture.mjs';

const output = process.argv[2];
if (!output) throw new Error('저장할 HTML 파일의 경로를 지정하십시오.');
await writeFile(output, await buildDeckHtml(fixture()), { flag: 'wx' });
