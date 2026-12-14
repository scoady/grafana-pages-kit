// Read, write, pack and unpack Grafana PageExport files (kind PageExport, version 2, source version 1).
// scaffold/ holds the scaffold exactly as an export ships it; each page lives in pages/<name>/.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, SCAFFOLD_DIR, PAGES_DIR, pageDir } from './paths.mjs';

/** Scaffold files kept verbatim from the export: build config, lockfile and the SDK package. */
export const SCAFFOLD_FILES = ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'tsconfig.json'];
export const SCAFFOLD_PREFIX = 'packages/';
/** Page-owned files at the page root that travel inside the export. */
export const PAGE_ROOT_FILES = ['pages.bindings.json', 'pages.design.json'];
/** Text files under src/ that travel inside the export. */
const SRC_EXT = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.css', '.json', '.svg', '.md', '.glsl']);
export const MAX_EXPORT_BYTES = 1_500_000;

export function readExport(file) {
  const data = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
  if (data.kind !== 'PageExport' || data.version !== 2 || data.source?.version !== 1) {
    throw new Error(`${file} is not a PageExport v2 / source v1 file.`);
  }
  if (data.source.binaryFiles && Object.keys(data.source.binaryFiles).length) {
    console.warn(`warning: ${file} has binaryFiles; they are kept in .binary.json beside the page.`);
  }
  return data;
}

const isScaffoldFile = (name) => SCAFFOLD_FILES.includes(name) || name.startsWith(SCAFFOLD_PREFIX);

function writeTree(base, files) {
  for (const [name, text] of Object.entries(files)) {
    if (name.includes('..') || path.isAbsolute(name)) throw new Error(`Refusing unsafe path in export: ${name}`);
    const out = path.join(base, name);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, text);
  }
}

/** Replace scaffold/ with the scaffold inside an export. */
export function installScaffold(exportFile) {
  const data = readExport(exportFile);
  const files = Object.fromEntries(Object.entries(data.source.files).filter(([name]) => isScaffoldFile(name)));
  for (const name of SCAFFOLD_FILES) {
    if (typeof files[name] !== 'string') throw new Error(`The export has no scaffold ${name}.`);
  }
  fs.rmSync(path.join(SCAFFOLD_DIR, 'packages'), { recursive: true, force: true });
  writeTree(SCAFFOLD_DIR, files);
  // The page template's own entry point is part of the scaffold contract; keep a copy for new pages.
  const template = {};
  for (const name of ['src/main.tsx', 'src/assets.d.ts']) {
    if (typeof data.source.files[name] === 'string') template[name] = data.source.files[name];
  }
  fs.rmSync(path.join(SCAFFOLD_DIR, 'template'), { recursive: true, force: true });
  writeTree(path.join(SCAFFOLD_DIR, 'template'), template);
  fs.writeFileSync(
    path.join(SCAFFOLD_DIR, 'scaffold.lock.json'),
    JSON.stringify({ source: path.basename(exportFile), title: data.title, installedAt: new Date().toISOString(),
      files: Object.keys(files).length }, null, 2) + '\n'
  );
  return Object.keys(files).length;
}

/** Turn an export into an editable page folder. Scaffold files are not copied: the root owns them. */
export function unpackPage(exportFile, name) {
  const data = readExport(exportFile);
  const dir = pageDir(name);
  if (fs.existsSync(dir)) throw new Error(`pages/${name} already exists.`);
  const own = Object.fromEntries(Object.entries(data.source.files).filter(([file]) => !isScaffoldFile(file)));
  writeTree(dir, own);
  if (data.source.binaryFiles && Object.keys(data.source.binaryFiles).length) {
    fs.writeFileSync(path.join(dir, '.binary.json'), JSON.stringify(data.source.binaryFiles));
  }
  writePageMeta(name, { title: data.title });
  return Object.keys(own).length;
}

export function readPageMeta(name) {
  const file = path.join(pageDir(name), 'page.json');
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { title: name };
}
export function writePageMeta(name, meta) {
  fs.writeFileSync(path.join(pageDir(name), 'page.json'), JSON.stringify(meta, null, 2) + '\n');
}

function walk(dir, base = dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, base, out);
    else out.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return out;
}

/** Assemble the importable PageExport: the pristine scaffold plus the page's own files. */
export function packPage(name, { title } = {}) {
  const dir = pageDir(name);
  if (!fs.existsSync(path.join(dir, 'src'))) throw new Error(`pages/${name}/src does not exist.`);
  const files = {};
  for (const file of SCAFFOLD_FILES) files[file] = fs.readFileSync(path.join(SCAFFOLD_DIR, file), 'utf8');
  for (const file of walk(path.join(SCAFFOLD_DIR, 'packages'))) {
    files['packages/' + file] = fs.readFileSync(path.join(SCAFFOLD_DIR, 'packages', file), 'utf8');
  }
  for (const file of walk(path.join(dir, 'src'))) {
    if (!SRC_EXT.has(path.extname(file))) {
      console.warn(`skip src/${file}: only text sources travel in an export (inline binaries as data modules).`);
      continue;
    }
    files['src/' + file] = fs.readFileSync(path.join(dir, 'src', file), 'utf8').replace(/^﻿/, '');
  }
  for (const file of PAGE_ROOT_FILES) {
    const full = path.join(dir, file);
    if (fs.existsSync(full)) files[file] = fs.readFileSync(full, 'utf8');
  }
  // Native imports need the bindings manifest even when the page declares none.
  files['pages.bindings.json'] ??= '{}\n';
  if (typeof files['src/main.tsx'] !== 'string') throw new Error(`pages/${name}/src/main.tsx is missing.`);
  const binaryFile = path.join(dir, '.binary.json');
  const binaryFiles = fs.existsSync(binaryFile) ? JSON.parse(fs.readFileSync(binaryFile, 'utf8')) : {};
  const page = { __inputs: [], kind: 'PageExport', version: 2, title: title || readPageMeta(name).title || name,
    source: { version: 1, files, binaryFiles } };
  const payload = JSON.stringify(page);
  const outDir = path.join(ROOT, 'dist');
  fs.mkdirSync(outDir, { recursive: true });
  const out = path.join(outDir, `${name}.page.json`);
  fs.writeFileSync(out, payload + '\n');
  const bytes = Buffer.byteLength(payload);
  return { out, bytes, files: Object.keys(files).length, overLimit: bytes > MAX_EXPORT_BYTES };
}

export function listPages() {
  if (!fs.existsSync(PAGES_DIR)) return [];
  return fs.readdirSync(PAGES_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(PAGES_DIR, entry.name, 'src')))
    .map((entry) => entry.name);
}
