// Minimal .env reader. Values stay in memory; nothing here logs them.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './paths.mjs';

let cached;
export function loadEnv() {
  if (cached) return cached;
  const fromFile = {};
  const file = path.join(ROOT, '.env');
  if (fs.existsSync(file)) {
    for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq < 1) continue;
      let value = line.slice(eq + 1).trim();
      if (/^(['"]).*\1$/.test(value)) value = value.slice(1, -1);
      fromFile[line.slice(0, eq).trim()] = value;
    }
  }
  // Real environment variables win over the file.
  cached = { ...fromFile, ...Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== undefined)) };
  return cached;
}

export function grafanaConfig() {
  const env = loadEnv();
  const url = (env.GRAFANA_URL || '').replace(/\/+$/, '');
  const token = env.GRAFANA_TOKEN || '';
  return { url, token, live: Boolean(url && token) };
}
