// Adapted from UltraAISlide scripts/ultra-ai-slide.mjs.
import { main } from '../lib/server/cli.mjs';

process.exitCode = await main(process.argv.slice(2), {
  stdin: process.stdin, stdout: process.stdout, stderr: process.stderr,
  env: process.env, cwd: process.cwd()
});
