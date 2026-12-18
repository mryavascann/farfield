/**
 * Serve the single-file check page on 0.0.0.0:8787 so a phone or another browser on the
 * LAN can open it over plain http (an insecure context, no crypto.subtle).
 *
 * Usage: npm run m0:insecure   then open http://<this machine's LAN IP>:8787
 * Also writes the built page to dist/insecure-context/index.html.
 */
import { createServer } from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPage } from './build';

const PORT = Number(process.env.PORT ?? 8787);
const HOST = '0.0.0.0';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

const { html, scriptBytes } = await buildPage();
const outDir = resolve(ROOT, 'dist/insecure-context');
mkdirSync(outDir, { recursive: true });
writeFileSync(resolve(outDir, 'index.html'), html);

const server = createServer((req, res) => {
  const path = (req.url ?? '/').split('?')[0];
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405).end();
    return;
  }
  if (path === '/' || path === '/index.html') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(req.method === 'HEAD' ? undefined : html);
    return;
  }
  res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
});

server.listen(PORT, HOST, () => {
  const lan = Object.values(networkInterfaces())
    .flat()
    .filter((i) => i && i.family === 'IPv4' && !i.internal)
    .map((i) => `http://${i!.address}:${PORT}`);
  console.log(`page built: ${Buffer.byteLength(html)} bytes (script ${scriptBytes} bytes)`);
  console.log(`serving on ${HOST}:${PORT}`);
  console.log(`  local (secure context):    http://localhost:${PORT}`);
  for (const u of lan) console.log(`  LAN (insecure context):    ${u}`);
  console.log('Ctrl+C to stop.');
});
