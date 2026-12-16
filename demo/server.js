import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const types = { html: 'text/html', js: 'text/javascript', css: 'text/css', png: 'image/png' };
const server = createServer(async (req, res) => {
  const path = req.url === '/' || req.url === '/home' ? 'home.html' : req.url.slice(1);
  const ext = path.split('.').pop();
  if (/^[a-z0-9]+\.(html|js|css|png)$/.test(path) && path !== 'server.js') {
    const base = ['home.html', 'demo.js'].includes(path) ? './' : '../extension/';
    try {
      const file = await readFile(new URL(base + path, import.meta.url));
      res.writeHead(200, { 'Content-Type': types[ext], 'Cache-Control': 'no-store' });
      res.end(file);
      return;
    } catch {}
  }
  res.writeHead(404).end();
});
server.listen(4179, '127.0.0.1', () => console.log('Feed Sieve preview at http://127.0.0.1:4179/home'));
