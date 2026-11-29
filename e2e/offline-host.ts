import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';

// A dedicated origin lets the test physically stop its server without disrupting
// parallel tests. WebKit's offline emulation currently breaks SW-served navigation
// (microsoft/playwright#42775); shutting down the host tests real cache availability.
export async function offlineHost({ directory = 'dist', base = '/' } = {}) {
  const root = resolve(directory);
  const mime: Record<string, string> = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.csv': 'text/csv' };
  const server = createServer(async (req, res) => {
    try {
      const path = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname);
      if (!path.startsWith(base)) { res.writeHead(404).end(); return; }
      const relative = path.slice(base.length);
      const file = resolve(root, relative || 'index.html');
      if (!file.startsWith(root + sep)) { res.writeHead(403).end(); return; }
      const content = await readFile(file);
      res.writeHead(200, { 'Content-Type': mime[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(content);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Offline test server did not start.');
  let closed = false;
  return { url: `http://127.0.0.1:${address.port}${base}`, async close() {
    if (closed) return;
    closed = true; server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  } };
}
