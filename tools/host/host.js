// The host side of the Grafana Pages bridge (protocol version 1), as the SDK in
// scaffold/packages/pages-sdk/src/bridge.ts expects it. The page runs in a sandboxed,
// opaque-origin iframe without allow-forms or allow-same-origin, like it does in Grafana.
const PROTOCOL = 1;
const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const chromeless = params.get('chrome') === '0';

const ui = {
  page: $('page'), theme: $('theme'), range: $('range'), mode: $('mode'), width: $('width'),
  status: $('status'), wrap: $('frameWrap'), overlay: $('overlay'), log: $('log'),
};

let state = { pages: [], builds: {}, live: false };
let frame;
let port;
let pingTimer;
let lastPong = 0;
let pendingPing = 0;
const cancelled = new Set();
const streams = new Map(); // query-subscribe id -> body, re-run on fixture changes
const tools = new Map();
let toolCallId = 1_000_000;
const toolCalls = new Map();
let urlKeys = [];
const urlState = {};
for (const [key, value] of params) if (key.startsWith('s.')) urlState[key.slice(2)] = value;

const context = () => ({
  range: { from: ui.range.value, to: 'now' },
  colorMode: ui.theme.value,
  timezone: 'browser',
  locale: navigator.language || 'en',
  refresh: refreshCount,
  viewer: { login: 'local', name: 'Local viewer' },
  urlState: { ...urlState },
});
let refreshCount = 0;

// ---------- log ----------
function log(direction, type, detail, level = '') {
  if (chromeless) return;
  const li = document.createElement('li');
  if (level) li.className = level;
  const time = new Date().toLocaleTimeString([], { hour12: false });
  li.innerHTML = `<span class="dir">${time} ${direction}</span><span class="t"></span>`;
  li.querySelector('.t').textContent = type;
  if (detail !== undefined) {
    const text = typeof detail === 'string' ? detail : JSON.stringify(detail, null, 2);
    if (text.length < 90 && !text.includes('\n')) li.append(document.createTextNode(text));
    else {
      const d = document.createElement('details');
      d.innerHTML = '<summary></summary><pre></pre>';
      d.querySelector('summary').textContent = text.slice(0, 90).replace(/\s+/g, ' ') + '…';
      d.querySelector('pre').textContent = text.length > 20000 ? text.slice(0, 20000) + '\n…truncated' : text;
      li.append(d);
    }
  }
  ui.log.prepend(li);
  while (ui.log.children.length > 400) ui.log.lastChild.remove();
}
function toast(text) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = text;
  document.body.append(el);
  setTimeout(() => el.remove(), 5000);
}
const setStatus = (text, kind = '') => {
  ui.status.textContent = text;
  ui.status.className = 'status ' + kind;
};

// ---------- server calls ----------
async function api(route, body) {
  const response = await fetch('/api/' + route, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ page: ui.page.value, ...body }),
  });
  const data = await response.json().catch(() => ({ error: `HTTP ${response.status}` }));
  if (!response.ok || data.error) throw Object.assign(new Error(data.error || `HTTP ${response.status}`), { status: response.status });
  return data;
}

// ---------- frame lifecycle ----------
function mountFrame() {
  clearInterval(pingTimer);
  port?.close();
  port = undefined;
  streams.clear();
  tools.clear();
  urlKeys = [];
  renderTools();
  renderUrlState();
  const name = ui.page.value;
  if (!name) return;
  const build = state.builds[name];
  showBuildError(build);
  if (build && !build.ok) return;
  frame = document.createElement('iframe');
  // Same capabilities Grafana grants: scripts and popups, no forms, opaque origin.
  frame.setAttribute('sandbox', 'allow-scripts allow-popups allow-popups-to-escape-sandbox allow-downloads');
  frame.title = name;
  frame.src = `/frame/${encodeURIComponent(name)}/index.html?v=${build?.at ?? Date.now()}`;
  frame.addEventListener('load', () => connect(frame));
  ui.wrap.replaceChildren(frame);
  applyWidth();
}

function connect(target) {
  const channel = new MessageChannel();
  port = channel.port1;
  port.onmessage = (event) => onPageMessage(event.data);
  port.start();
  target.contentWindow.postMessage({ type: 'grafana-pages:init', version: PROTOCOL, context: context() }, '*', [channel.port2]);
  log('→', 'grafana-pages:init', context());
  lastPong = Date.now();
  pingTimer = setInterval(() => {
    if (pendingPing && Date.now() - lastPong > 10000) setStatus('Page is not answering pings (Grafana would remove it)', 'bad');
    pendingPing += 1;
    port?.postMessage({ type: 'ping', id: pendingPing });
  }, 5000);
}

const post = (message, quiet = false) => {
  port?.postMessage(message);
  if (!quiet) log('→', message.type, message);
};
const pushContext = () => post({ type: 'context', context: context() });
const reply = (id, value) => post({ type: 'result', id, value });
const fail = (id, error) => post({ type: 'result', id, error: String(error?.message ?? error) });

// ---------- page -> host ----------
async function onPageMessage(message) {
  if (!message || typeof message !== 'object') return;
  const { type, id } = message;
  if (type === 'pong') {
    lastPong = Date.now();
    pendingPing = 0;
    return;
  }
  log('←', type, message, type === 'error' ? 'err' : '');
  try {
    switch (type) {
      case 'ready':
        setStatus(message.starter ? 'Ready (starter template)' : 'Ready', 'ok');
        break;
      case 'error':
        setStatus('Page error: ' + message.message, 'bad');
        break;
      case 'cancel':
        cancelled.add(id);
        streams.delete(id);
        break;
      case 'query-subscribe':
        streams.set(id, message);
        await runStream(id, message);
        break;
      case 'user-storage':
        reply(id, (await api('storage', { options: message.options })).value);
        break;
      case 'datasources':
        reply(id, (await api('datasources', { mode: ui.mode.value })).value);
        break;
      case 'assistant-generate':
        await assistant(id, message.options);
        break;
      case 'assistant-open':
        toast('Assistant would open with a draft:\n' + (message.options?.prompt ?? ''));
        reply(id, null);
        break;
      case 'navigate':
        toast('Grafana would navigate to:\n' + JSON.stringify(message.path));
        reply(id, null);
        break;
      case 'mcp-connection':
      case 'mcp-connect':
        reply(id, (await api('mcp', { type, body: { server: message.server } })).value);
        break;
      case 'mcp-call':
        reply(id, (await api('mcp', { type, body: message.options })).value);
        break;
      case 'actions-list':
      case 'panel-catalog':
        reply(id, []);
        break;
      case 'range':
        ui.range.value = [...ui.range.options].some((o) => o.value === message.range?.from) ? message.range.from : ui.range.value;
        pushContext();
        break;
      case 'refresh':
        refreshCount += 1;
        pushContext();
        break;
      case 'timezone':
        pushContext();
        break;
      case 'url-state':
        if (message.value === undefined) delete urlState[message.key];
        else urlState[message.key] = message.value;
        syncAddress();
        renderUrlState();
        pushContext();
        break;
      case 'url-state-register':
        urlKeys = message.keys ?? [];
        renderUrlState();
        break;
      case 'tools-register':
        tools.clear();
        for (const tool of message.tools ?? []) tools.set(tool.name, tool);
        renderTools();
        break;
      case 'tool-result': {
        const out = toolCalls.get(id);
        if (out) out.textContent = message.error ? 'Error: ' + message.error : JSON.stringify(message.value, null, 2);
        break;
      }
      default:
        // panels, panel-data, speaker-notes, capture-result and anything newer: logged only.
        if (typeof id === 'number' && !['capture-result', 'tool-result'].includes(type)) {
          fail(id, `"${type}" is not available in the local host.`);
        }
    }
  } catch (error) {
    log('!', type, error.message, 'err');
    if (typeof id === 'number' && type !== 'query-subscribe') fail(id, error);
  }
}

async function runStream(id, message) {
  const { binding, query, range, variables, background } = message;
  try {
    const out = await api('query', { mode: ui.mode.value, body: { binding, query, range, variables, background } });
    if (cancelled.has(id)) return;
    post({ type: 'query-result', id, value: out.value }, true);
    log('→', 'query-result', `${binding ?? query?.title ?? ''} · ${out.source} · ${out.value.frames.length} frame(s)${out.value.errors.length ? ' · ' + out.value.errors[0].message : ''}`,
      out.value.errors.length ? 'warn' : '');
    post({ type: 'query-complete', id }, true);
  } catch (error) {
    if (cancelled.has(id)) return;
    post({ type: 'query-error', id, error: { message: error.message, status: error.status } });
  }
}

async function assistant(id, options) {
  const response = await fetch('/api/assistant', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ page: ui.page.value, options }),
  });
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let cut;
    while ((cut = buffer.indexOf('\n')) >= 0) {
      const line = JSON.parse(buffer.slice(0, cut));
      buffer = buffer.slice(cut + 1);
      if (cancelled.has(id)) continue;
      if (line.delta !== undefined) post({ type: 'assistant-delta', id, delta: line.delta }, true);
      else if (line.error) fail(id, line.error);
      else if (line.done) reply(id, line.text);
    }
  }
}

// ---------- inspector ----------
function renderTools() {
  const box = $('tools');
  if (!box) return;
  if (!tools.size) {
    box.innerHTML = '<p class="muted">No page tools registered (usePageTool).</p>';
    return;
  }
  box.replaceChildren(...[...tools.values()].map((tool) => {
    const card = document.createElement('div');
    card.className = 'card';
    card.innerHTML = '<h4></h4><p></p><textarea spellcheck="false"></textarea><button type="button">Run as Assistant</button><pre></pre>';
    card.querySelector('h4').textContent = `${tool.title} · ${tool.name}`;
    card.querySelector('p').textContent = tool.description;
    const args = Object.fromEntries(Object.keys(tool.parameters?.properties ?? {}).map((k) => [k, null]));
    card.querySelector('textarea').value = JSON.stringify(args, null, 2);
    const out = card.querySelector('pre');
    card.querySelector('button').onclick = () => {
      let parsed;
      try {
        parsed = JSON.parse(card.querySelector('textarea').value || '{}');
      } catch (e) {
        out.textContent = 'Arguments are not JSON: ' + e.message;
        return;
      }
      const callId = ++toolCallId;
      toolCalls.set(callId, out);
      out.textContent = 'Running…';
      post({ type: 'tool-call', id: callId, name: tool.name, args: parsed });
    };
    return card;
  }));
}

function renderUrlState() {
  const box = $('urlstate');
  if (!box) return;
  if (!urlKeys.length) {
    box.innerHTML = '<p class="muted">No URL state keys registered (useUrlState).</p>';
    return;
  }
  box.replaceChildren(...urlKeys.map((entry) => {
    const card = document.createElement('div');
    card.className = 'card';
    card.innerHTML = '<h4></h4><p></p>';
    card.querySelector('h4').textContent = entry.key;
    card.querySelector('p').textContent = entry.description ?? '';
    const current = urlState[entry.key] ?? entry.defaultValue;
    const control = entry.values?.length ? document.createElement('select') : document.createElement('input');
    if (entry.values?.length) for (const v of entry.values) control.append(new Option(v, v, false, v === current));
    else control.value = current;
    control.onchange = () => {
      urlState[entry.key] = control.value;
      syncAddress();
      pushContext();
    };
    card.append(control);
    return card;
  }));
}

function renderInfo() {
  const build = state.builds[ui.page.value];
  $('info').innerHTML = '<dl class="kv"></dl><p class="muted">The page runs in a sandboxed frame with an opaque origin and no forms, like Grafana. ' +
    'Queries go to fixtures in pages/&lt;page&gt;/fixtures/ or, in Live mode, to the stack in .env through this local server.</p>';
  const rows = {
    'Live data': state.live ? `available (${state.grafanaUrl})` : 'not configured',
    Assistant: state.assistant === 'anthropic' ? 'Anthropic API stand-in' : 'local stub',
    'Design packages': state.shims ? 'local shims (no registry token)' : 'real @grafana-design packages',
    'Last build': build ? `${build.ok ? 'ok' : 'failed'} in ${build.ms} ms` : 'pending',
  };
  const dl = $('info').querySelector('dl');
  for (const [k, v] of Object.entries(rows)) {
    const dt = document.createElement('dt');
    dt.textContent = k;
    const dd = document.createElement('dd');
    dd.textContent = v;
    dl.append(dt, dd);
  }
}

function showBuildError(build) {
  ui.overlay.hidden = !build || build.ok;
  if (build && !build.ok) {
    ui.overlay.textContent = `Build failed for ${ui.page.value}\n\n${build.errors}`;
    setStatus('Build failed', 'bad');
  }
}

function syncAddress() {
  const next = new URLSearchParams();
  next.set('page', ui.page.value);
  next.set('theme', ui.theme.value);
  next.set('range', ui.range.value);
  next.set('mode', ui.mode.value);
  if (ui.width.value) next.set('width', ui.width.value);
  if (chromeless) next.set('chrome', '0');
  for (const [k, v] of Object.entries(urlState)) next.set('s.' + k, v);
  history.replaceState(null, '', '?' + next);
}

function applyWidth() {
  ui.wrap.style.width = ui.width.value ? ui.width.value + 'px' : '100%';
}

// ---------- wiring ----------
async function init() {
  if (chromeless) {
    document.querySelector('.bar').hidden = true;
    $('inspector').hidden = true;
    document.querySelector('.main').style.height = '100%';
  }
  state = await (await fetch('/api/state')).json();
  for (const name of state.pages) ui.page.append(new Option(name, name));
  ui.page.value = params.get('page') && state.pages.includes(params.get('page')) ? params.get('page') : state.pages[0];
  for (const [key, el] of [['theme', ui.theme], ['range', ui.range], ['mode', ui.mode], ['width', ui.width]]) {
    if (params.get(key) !== null) el.value = params.get(key);
  }
  if (!state.live) ui.mode.querySelector('[value=live]').textContent = 'Live (set GRAFANA_URL/TOKEN)';

  ui.page.onchange = () => { syncAddress(); renderInfo(); mountFrame(); };
  ui.theme.onchange = () => { syncAddress(); pushContext(); };
  ui.range.onchange = () => { syncAddress(); pushContext(); };
  ui.mode.onchange = () => { syncAddress(); refreshCount += 1; pushContext(); };
  ui.width.onchange = () => { syncAddress(); applyWidth(); };
  $('refresh').onclick = () => { refreshCount += 1; pushContext(); };
  $('reload').onclick = mountFrame;
  $('clear').onclick = () => ui.log.replaceChildren();
  $('toggle').onclick = () => { $('inspector').hidden = !$('inspector').hidden; };
  $('pack').onclick = async () => {
    try {
      const out = await api('pack', {});
      const kb = Math.round(out.bytes / 1024);
      const warn = out.findings.length ? `\n⚠ Possible credentials: ${out.findings.map((f) => `${f.kind} in ${f.file}`).join('; ')}. Remove before importing.` : '';
      toast(`Wrote ${out.out} (${kb} KB, ${out.files} files)${out.overLimit ? '\n⚠ Over 1.5 MB (advisory).' : ''}${warn}\nImport it from Grafana: Pages > Import page.`);
    } catch (error) {
      toast('Export failed: ' + error.message);
    }
  };
  for (const tab of document.querySelectorAll('.tabs button')) {
    tab.onclick = () => {
      document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('on', b === tab));
      document.querySelectorAll('.pane').forEach((p) => { p.hidden = p.dataset.pane !== tab.dataset.tab; });
      if (tab.dataset.tab === 'info') renderInfo();
    };
  }

  const events = new EventSource('/api/events');
  events.addEventListener('build', (event) => {
    const build = JSON.parse(event.data);
    state.builds[build.page] = build;
    if (build.page !== ui.page.value) return;
    log('⟳', 'build', build.ok ? `ok in ${build.ms} ms` : build.errors, build.ok ? '' : 'err');
    if (build.ok) setStatus('Rebuilt, reloading…');
    mountFrame();
  });
  events.addEventListener('fixtures', (event) => {
    if (JSON.parse(event.data).page !== ui.page.value) return;
    log('⟳', 'fixtures changed', 're-running queries');
    refreshCount += 1;
    pushContext();
  });
  syncAddress();
  renderInfo();
  mountFrame();
}

window.__pagesHost = { context, tools: () => [...tools.values()], urlState: () => ({ ...urlState }) };
init().catch((error) => setStatus('Host failed to start: ' + error.message, 'bad'));
