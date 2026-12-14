// Local Grafana host: serves the host shell and built pages, rebuilds on save, and answers bridge requests.
// Binds to 127.0.0.1 only. Nothing runs in a cloud runner; live data is opt-in through .env.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { ROOT, pageDir } from './paths.mjs';
import { watchPage, devOutDir, formatMessages } from './build.mjs';
import { listPages, packPage } from './pageexport.mjs';
import { runQuery, listDatasources, userStorage, generate, mcp } from './data.mjs';
import { grafanaConfig, loadEnv } from './env.mjs';
import { scanForSecrets } from './secrets.mjs';

const HOST_DIR = path.join(ROOT, 'tools', 'host');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.map': 'application/json', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.otf': 'font/otf', '.eot': 'application/vnd.ms-fontobject',
};

function sendFile(res, file, extraHeaders = {}) {
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
    return;
  }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store', ...extraHeaders });
  fs.createReadStream(file).pipe(res);
}

function safeJoin(base, rel) {
  const full = path.resolve(base, '.' + path.sep + decodeURIComponent(rel));
  return full.startsWith(path.resolve(base)) ? full : null;
}

const json = (res, status, body) => {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
};

async function readBody(req) {
  let text = '';
  for await (const chunk of req) {
    text += chunk;
    if (text.length > 5_000_000) throw new Error('Request body too large');
  }
  return text ? JSON.parse(text) : {};
}

export async function startServer({ pages, port = 9930, host = '127.0.0.1' }) {
  const names = pages.length ? pages : listPages();
  if (!names.length) throw new Error('No pages yet. Create one: node tools/gpages.mjs new my-page');
  for (const name of names) if (!fs.existsSync(path.join(pageDir(name), 'src'))) throw new Error(`pages/${name}/src not found.`);

  const clients = new Set();
  const builds = {};
  const broadcast = (event, data) => {
    const frame = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const client of clients) client.write(frame);
  };

  const contexts = [];
  for (const name of names) {
    let firstBuild;
    const firstBuilt = new Promise((resolve) => { firstBuild = resolve; });
    contexts.push(await watchPage(name, ({ errors, warnings, ms }) => {
      builds[name] = { ok: !errors.length, errors: formatMessages(errors), warnings: warnings.length, ms, at: Date.now() };
      console.log(errors.length ? `✗ ${name}: build failed\n${builds[name].errors}` : `✓ ${name}: built in ${ms} ms`);
      broadcast('build', { page: name, ...builds[name] });
      firstBuild();
    }));
    await firstBuilt;
    // Fixture edits re-run the page's queries without a rebuild.
    const fixtures = path.join(pageDir(name), 'fixtures');
    fs.mkdirSync(fixtures, { recursive: true });
    let debounce;
    fs.watch(fixtures, { recursive: true }, () => {
      clearTimeout(debounce);
      debounce = setTimeout(() => broadcast('fixtures', { page: name }), 120);
    });
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const parts = url.pathname.split('/').filter(Boolean);
    try {
      if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) return sendFile(res, path.join(HOST_DIR, 'index.html'));
      if (req.method === 'GET' && parts[0] === 'host') {
        const file = safeJoin(HOST_DIR, parts.slice(1).join('/'));
        return file ? sendFile(res, file) : json(res, 400, { error: 'bad path' });
      }
      if (req.method === 'GET' && parts[0] === 'frame' && parts[1]) {
        // The page frame is sandboxed with an opaque origin, as in Grafana, so fonts and maps need CORS.
        const file = safeJoin(devOutDir(parts[1]), parts.slice(2).join('/') || 'index.html');
        return file ? sendFile(res, file, { 'Access-Control-Allow-Origin': '*' }) : json(res, 400, { error: 'bad path' });
      }
      if (req.method === 'GET' && url.pathname === '/api/state') {
        const env = loadEnv();
        return json(res, 200, {
          pages: names, builds, live: grafanaConfig().live,
          grafanaUrl: grafanaConfig().url || null,
          assistant: env.ANTHROPIC_API_KEY ? 'anthropic' : 'stub',
          shims: !fs.existsSync(path.join(ROOT, '.npmrc')),
        });
      }
      if (req.method === 'GET' && url.pathname === '/api/events') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
        res.write('retry: 1000\n\n');
        clients.add(res);
        req.on('close', () => clients.delete(res));
        return;
      }
      if (req.method !== 'POST' || parts[0] !== 'api') return json(res, 404, { error: 'not found' });

      const body = await readBody(req);
      const page = body.page;
      if (!names.includes(page)) return json(res, 400, { error: `Unknown page ${page}` });
      switch (parts[1]) {
        case 'query': {
          const out = await runQuery(page, body.body, body.mode);
          return json(res, 200, out);
        }
        case 'datasources':
          return json(res, 200, { value: await listDatasources(page, body.mode) });
        case 'storage':
          return json(res, 200, { value: userStorage(page, body.options ?? {}) });
        case 'mcp':
          return json(res, 200, { value: mcp(page, body.type, body.body ?? {}) });
        case 'assistant': {
          res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' });
          const controller = new AbortController();
          req.on('close', () => controller.abort());
          try {
            const text = await generate(page, body.options ?? {}, (delta) => res.write(JSON.stringify({ delta }) + '\n'), controller.signal);
            res.end(JSON.stringify({ done: true, text }) + '\n');
          } catch (error) {
            res.end(JSON.stringify({ error: error.message }) + '\n');
          }
          return;
        }
        case 'pack': {
          const result = packPage(page);
          const findings = scanForSecrets(result.out);
          return json(res, 200, { ...result, out: path.relative(ROOT, result.out), findings });
        }
        default:
          return json(res, 404, { error: 'not found' });
      }
    } catch (error) {
      if (!res.headersSent) json(res, error.status && error.status < 600 ? error.status : 500, { error: error.message });
      else res.end();
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  const address = `http://${host === '0.0.0.0' ? 'localhost' : host}:${port}/`;
  console.log(`Grafana Pages local host: ${address}  (pages: ${names.join(', ')})`);
  console.log(grafanaConfig().live ? `Live data available from ${grafanaConfig().url}` : 'Fixture data only (set GRAFANA_URL and GRAFANA_TOKEN in .env for live queries).');
  return {
    address,
    async close() {
      for (const client of clients) client.end();
      await Promise.all(contexts.map((ctx) => ctx.dispose()));
      await new Promise((r) => server.close(r));
    },
  };
}
