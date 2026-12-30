// Run the extracted CLI with the same two in-memory transports as the server tests.
import { EventEmitter } from 'node:events';
import { pathToFileURL } from 'node:url';

const { main } = await import(pathToFileURL(process.argv[2]));
process.exitCode = await main(['doctor', '--json'], {
  stdin: process.stdin, stdout: process.stdout, stderr: process.stderr, cwd: process.cwd(), env: process.env,
  createServer() {
    return Object.assign(new EventEmitter(), {
      listen(port, host, cb) { cb(); },
      close(cb) { cb(); },
    });
  },
  loopbackRequest({ hostname, method, path, headers }, accept, receive) {
    const out = new EventEmitter();
    const request = { method, url: path, socket: { remotePort: 51000, remoteAddress: hostname },
      headers: Object.fromEntries(new Headers(headers)) };
    out.end = () => receive(request, {
      socket: { localPort: 51000 }, resume() {},
      writeHead(status, entries) {
        this.statusCode = status;
        this.headers = Object.fromEntries(new Headers(entries));
      },
      end() { accept(this); out.emit('close'); },
    });
    return out;
  },
});
