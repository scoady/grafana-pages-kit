// Answers the requests a page makes over the Pages bridge, the way the Grafana host would:
// queries (fixtures or a real stack's /api/ds/query), per-viewer storage, inline Assistant, MCP.
import fs from 'node:fs';
import path from 'node:path';
import { LOCAL_DIR, pageDir } from './paths.mjs';
import { grafanaConfig, loadEnv } from './env.mjs';

const readJson = (file, fallback) =>
  fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')) : fallback;

export function bindings(name) {
  return readJson(path.join(pageDir(name), 'pages.bindings.json'), {});
}

/** {binding} or {query} from the SDK's query-subscribe body -> a full QueryRequest plus its fixture key. */
function resolveRequest(name, body) {
  if (typeof body.binding === 'string') {
    const declared = bindings(name)[body.binding];
    if (!declared) throw Object.assign(new Error(`Unknown binding "${body.binding}". Declare it in pages.bindings.json.`), { status: 400 });
    // Official schema: { title, datasourceUid, query }. The host adds refId A and the datasource.
    const request = declared.targets ? { ...declared } : {
      title: declared.title,
      datasource: declared.datasourceUid,
      targets: [{ refId: 'A', ...declared.query }],
    };
    return { key: body.binding, request: { ...request, variables: body.variables ?? declared.variables } };
  }
  const request = body.query;
  if (!request || !Array.isArray(request.targets)) throw Object.assign(new Error('Query has no targets.'), { status: 400 });
  return { key: request.targets[0]?.refId ?? 'A', request };
}

const slug = (text) => String(text).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** Fixture lookup order: fixtures/<binding or first refId>.json, then fixtures/<slug of title>.json. */
function fixtureFor(name, key, request) {
  const dir = path.join(pageDir(name), 'fixtures');
  for (const candidate of [key, slug(request.title || '')]) {
    if (!candidate) continue;
    const file = path.join(dir, `${candidate}.json`);
    if (fs.existsSync(file)) return { file, data: readJson(file) };
  }
  return null;
}

/** Accepts [frame...], {frames:[...]}, or {error:"..."}; frames in DTO (fields[].values) or data-plane (schema/data) form. */
function normaliseFixture(data, refId) {
  if (data && !Array.isArray(data) && data.error) return { error: String(data.error) };
  const frames = Array.isArray(data) ? data : data?.frames ?? [];
  return { frames: frames.map((frame) => toDto(frame, frame.refId ?? refId)) };
}

/** Grafana's /api/ds/query frame {schema, data} -> DataFrameDTO {name, refId, fields:[{name,type,labels,config,values}]}. */
function toDto(frame, refId) {
  if (Array.isArray(frame.fields) && frame.fields.every((f) => Array.isArray(f.values))) return { refId, ...frame };
  const schema = frame.schema ?? {};
  const values = frame.data?.values ?? [];
  return {
    name: schema.name,
    refId: schema.refId ?? refId,
    meta: schema.meta,
    fields: (schema.fields ?? []).map((field, i) => ({
      name: field.name,
      type: field.type,
      labels: field.labels,
      config: field.config ?? {},
      values: values[i] ?? [],
    })),
  };
}

function substitute(value, variables) {
  if (!variables || typeof value !== 'string') return value;
  return value.replace(/\$\{(\w+)(?::\w+)?\}|\$(\w+)/g, (match, braced, bare) => {
    const v = variables[braced ?? bare];
    if (v === undefined) return match;
    return Array.isArray(v) ? (v.length > 1 ? `(${v.join('|')})` : String(v[0] ?? '')) : String(v);
  });
}
const deepSubstitute = (value, variables) =>
  Array.isArray(value) ? value.map((v) => deepSubstitute(v, variables))
    : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, deepSubstitute(v, variables)]))
      : substitute(value, variables);

async function grafanaFetch(route, init = {}) {
  const { url, token, live } = grafanaConfig();
  if (!live) throw Object.assign(new Error('Live mode needs GRAFANA_URL and GRAFANA_TOKEN in .env.'), { status: 503 });
  const response = await fetch(url + route, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json', ...init.headers },
  });
  const text = await response.text();
  let body;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = { message: text.slice(0, 300) };
  }
  if (!response.ok) {
    throw Object.assign(new Error(body?.message || body?.error || `Grafana returned ${response.status}`), { status: response.status });
  }
  return body;
}

async function liveQuery(request, range) {
  const variables = request.variables;
  const body = {
    from: range?.from ?? 'now-1h',
    to: range?.to ?? 'now',
    queries: request.targets.map((target) => ({
      ...deepSubstitute(target, variables),
      datasource: target.datasource ?? { uid: request.datasource },
      maxDataPoints: request.maxDataPoints ?? 1000,
    })),
  };
  const result = await grafanaFetch('/api/ds/query', { method: 'POST', body: JSON.stringify(body) });
  const frames = [];
  const errors = [];
  for (const [refId, entry] of Object.entries(result?.results ?? {})) {
    if (entry.error) errors.push({ refId, message: entry.error, status: entry.status });
    for (const frame of entry.frames ?? []) frames.push(toDto(frame, refId));
  }
  return { frames, errors };
}

/** Returns { value: QueryResult-shaped object, source } or throws. */
export async function runQuery(name, body, mode) {
  const { key, request } = resolveRequest(name, body);
  const range = body.range;
  if (mode === 'live') {
    const { frames, errors } = await liveQuery(request, range);
    return { source: 'live', value: { frames, errors, state: errors.length && !frames.length ? 'error' : 'done', range } };
  }
  const fixture = fixtureFor(name, key, request);
  if (!fixture) {
    return { source: 'none', value: { frames: [], errors: [{ message: `No fixture for "${key}". Add pages/${name}/fixtures/${key}.json or switch to live data.` }], state: 'error', range } };
  }
  const { frames, error } = normaliseFixture(fixture.data, key);
  if (error) return { source: path.basename(fixture.file), value: { frames: [], errors: [{ message: error }], state: 'error', range } };
  return { source: path.basename(fixture.file), value: { frames, errors: [], state: 'done', range } };
}

export async function listDatasources(name, mode) {
  if (mode === 'live') {
    const list = await grafanaFetch('/api/datasources');
    return list.map(({ uid, name: dsName, type }) => ({ uid, name: dsName, type }));
  }
  return readJson(path.join(pageDir(name), 'fixtures', 'datasources.json'), []);
}

/** Per-page, per-viewer storage, like grafana.userStorage. Drafts in Grafana start empty on each import. */
export function userStorage(name, { operation, key, value }) {
  const file = path.join(LOCAL_DIR, 'storage', `${name}.json`);
  const store = readJson(file, {});
  if (operation === 'get') return store[key] ?? null;
  if (operation === 'set') store[key] = String(value);
  else if (operation === 'delete') delete store[key];
  else throw new Error(`Unknown storage operation ${operation}`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(store, null, 2));
  return null;
}

/**
 * Inline Assistant (useInlineAssistant). Streams text through onDelta and resolves with the full reply.
 * fixtures/assistant.json ({"reply": "..."} or {"error": "..."}) wins; then ANTHROPIC_API_KEY if set;
 * otherwise a labelled local stub so the page's loading, streaming and completion states can be exercised.
 */
export async function generate(name, { prompt, systemPrompt }, onDelta, signal) {
  const fixture = readJson(path.join(pageDir(name), 'fixtures', 'assistant.json'), null);
  const env = loadEnv();
  if (fixture?.error) throw new Error(String(fixture.error));
  if (!fixture && env.ANTHROPIC_API_KEY) return anthropic({ prompt, systemPrompt }, env, onDelta, signal);
  const reply = fixture?.reply ??
    `[local stub] Grafana Assistant is not connected in local preview. Prompt received (${String(prompt).length} characters). ` +
    'Add fixtures/assistant.json or ANTHROPIC_API_KEY in .env for real text.';
  for (const word of reply.split(/(?<=\s)/)) {
    if (signal?.aborted) throw new Error('Canceled');
    onDelta(word);
    await new Promise((r) => setTimeout(r, 15));
  }
  return reply;
}

async function anthropic({ prompt, systemPrompt }, env, onDelta, signal) {
  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    signal,
    headers: { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({
      model: env.ASSISTANT_MODEL || 'claude-sonnet-5-5',
      max_tokens: 2048,
      stream: true,
      ...(systemPrompt ? { system: systemPrompt } : {}),
      messages: [{ role: 'user', content: String(prompt) }],
    }),
  });
  if (!response.ok) throw new Error(`Assistant stand-in failed: HTTP ${response.status}`);
  let text = '';
  let buffer = '';
  const decoder = new TextDecoder();
  for await (const chunk of response.body) {
    buffer += decoder.decode(chunk, { stream: true });
    let cut;
    while ((cut = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, cut).trim();
      buffer = buffer.slice(cut + 1);
      if (!line.startsWith('data:')) continue;
      try {
        const event = JSON.parse(line.slice(5));
        if (event.type === 'content_block_delta' && event.delta?.type === 'text_delta') {
          text += event.delta.text;
          onDelta(event.delta.text);
        }
      } catch {
        // Ignore keep-alives and partial lines.
      }
    }
  }
  return text;
}

/** MCP: fixtures/mcp/<tool>.json answers as a succeeded call; everything else is "unavailable" locally. */
export function mcp(name, op, { server, tool, arguments: args }) {
  const dir = path.join(pageDir(name), 'fixtures', 'mcp');
  const connected = fs.existsSync(dir);
  if (op === 'mcp-connection') {
    return connected ? { server, name: 'Local fixtures', status: 'connected' }
      : { server, status: 'unavailable', message: 'No MCP fixtures in local preview (add fixtures/mcp/<tool>.json).' };
  }
  if (op === 'mcp-connect') return connected ? { status: 'connected' } : { status: 'failed', code: 'unavailable', message: 'MCP is not available in local preview.' };
  const file = path.join(dir, `${tool}.json`);
  if (!fs.existsSync(file)) return { status: 'failed', code: 'unavailable', message: `No fixture for MCP tool ${tool}.` };
  const raw = fs.readFileSync(file, 'utf8');
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    data = undefined;
  }
  void args;
  return { status: 'succeeded', text: raw, ...(data === undefined ? {} : { data }) };
}
