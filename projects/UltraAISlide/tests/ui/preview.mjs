// Resolve module URLs in memory: file: pages cannot fetch sibling ESM files in
// Chromium. The generated page contains no active endpoint or server token.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const ui = new URL('../../skills/ultra-ai-slide/ui/', import.meta.url);
const local = new URL('./', import.meta.url);
const read = url => readFileSync(url, 'utf8');
const data = (type, text) => 'data:' + type + ';base64,' + Buffer.from(text).toString('base64');

function moduleURL(url) {
  const source = read(url).replace(/from '([^']+\.mjs)'/g, (_, specifier) => {
    const dep = specifier.startsWith('../lib/core/')
      ? new URL('stubs/' + specifier.split('/').at(-1), local) : new URL(specifier, url);
    return "from '" + moduleURL(dep) + "'";
  });
  return data('text/javascript', source);
}

export function preview() {
  const logo = data('image/svg+xml', read(new URL('logo.svg', ui)));
  const css = read(new URL('styles.css', ui)).replace(/url\("[^"]+\.woff2"\) format\("woff2"\)/,
    'local("Pretendard Variable"), local("Apple SD Gothic Neo")');
  const body = read(new URL('index.html', ui)).split('<body>')[1].split('</body>')[0]
    .replaceAll('/ui/logo.svg', logo);
  return read(new URL('preview.html', local))
    .replace('LOGO_DATA', logo).replace('CSS_DATA', data('text/css', css))
    .replace('REPLAY_DATA', moduleURL(new URL('replay.mjs', local)))
    .replace('APP_DATA', moduleURL(new URL('app.mjs', ui)))
    .replace('<!-- APP_BODY -->', body);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) process.stdout.write(preview());
