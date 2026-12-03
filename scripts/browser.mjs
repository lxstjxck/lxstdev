import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';

const mime = {
  '.html':'text/html; charset=utf-8', '.css':'text/css', '.js':'text/javascript', '.mjs':'text/javascript',
  '.json':'application/json', '.webp':'image/webp', '.png':'image/png', '.jpg':'image/jpeg', '.svg':'image/svg+xml',
  '.woff':'font/woff', '.woff2':'font/woff2', '.xml':'application/xml', '.txt':'text/plain', '.ico':'image/x-icon'
};

export async function server(base, { legacy = false, headers = {} } = {}) {
  const instance = createServer(async (req, res) => {
    try {
      if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405).end(); return; }
      const pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
      if (legacy && !/^(?:\/$|\/index\.html$|\/(?:assets|licenses)\/)/.test(pathname)) { res.writeHead(404).end(); return; }
      let file = resolve(base, '.' + pathname);
      if (file !== base && !file.startsWith(base + sep)) { res.writeHead(403).end(); return; }
      if ((await stat(file)).isDirectory()) file = resolve(file, 'index.html');
      const body = await readFile(file);
      res.writeHead(200, { 'Content-Type': mime[extname(file)] || 'application/octet-stream', ...headers });
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise((ok, reject) => {
    instance.once('error', reject);
    instance.listen(0, '127.0.0.1', ok);
  });
  return { origin: 'http://127.0.0.1:' + instance.address().port, close: () => instance.close() };
}

export async function settled(page) {
  return page.evaluate(async () => {
    await document.fonts.ready;
    let y = 0;
    for (let i = 0; i < 80 && y < document.documentElement.scrollHeight; i++, y += Math.round(innerHeight * .8)) {
      window.scrollTo(0, y);
      await new Promise(requestAnimationFrame);
    }
    const images = Array.from(document.images).filter(image => image.getClientRects().length && (image.currentSrc || image.src));
    await Promise.race([
      Promise.all(images.map(image => image.decode().catch(() => undefined))),
      new Promise(resolve => setTimeout(resolve, 3200))
    ]);
    window.scrollTo(0, 0);
    await new Promise(requestAnimationFrame);
    return {
      broken: images.filter(image => !image.complete || image.naturalWidth === 0).length,
      overflow: document.documentElement.scrollWidth > innerWidth + 1,
      noindex: document.querySelector('meta[name=robots]')?.getAttribute('content') || '',
      body: (document.body.innerText || '').slice(0, 12000),
      obstructed: Boolean(document.querySelector('dialog[open], [role=dialog][aria-modal=true]:not([hidden])')?.getClientRects().length)
    };
  });
}
