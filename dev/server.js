'use strict';
// npm run dev: the web page and the function on this computer, with a fake
// Catalyst behind them. Data is in memory. It only listens on 127.0.0.1.
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { createFakeCatalyst, catalystHeaders } = require('./fake-catalyst');
const { TABLES } = require('./fixtures');

const PORT = Number(process.env.PORT || 3000);
const CLIENT = path.join(__dirname, '..', 'client');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };

async function main() {
  const fake = createFakeCatalyst({ tables: TABLES });
  await fake.start();
  const api = require('../functions/booking_api');

  const server = http.createServer(async (req, res) => {
    const { pathname } = new URL(req.url, 'http://local');
    if (pathname.startsWith('/server/booking_api')) {
      req.url = req.url.slice('/server/booking_api'.length) || '/';
      Object.assign(req.headers, catalystHeaders());
      return api(req, res);
    }
    if (pathname === '/') return res.writeHead(302, { Location: '/app/index.html' }).end();
    const file = path.join(CLIENT, path.normalize(pathname.replace(/^\/app/, '')));
    try {
      if (!file.startsWith(CLIENT + path.sep)) throw new Error('outside client');
      const data = await fs.readFile(file);
      return res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' }).end(data);
    } catch {
      return res.writeHead(404).end('Not found');
    }
  });
  server.listen(PORT, '127.0.0.1', () => console.log(`http://127.0.0.1:${PORT}/app/index.html`));
}

main();
