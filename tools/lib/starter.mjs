// `gpages new --template <name>`: copy a template from templates/ into pages/<name>.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, SCAFFOLD_DIR, pageDir } from './paths.mjs';
import { writePageMeta } from './pageexport.mjs';

export const TEMPLATES_DIR = path.join(ROOT, 'templates');

export function listTemplates() {
  if (!fs.existsSync(TEMPLATES_DIR)) return [];
  return fs.readdirSync(TEMPLATES_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(TEMPLATES_DIR, d.name, 'template.json')))
    .map((d) => ({ name: d.name, ...JSON.parse(fs.readFileSync(path.join(TEMPLATES_DIR, d.name, 'template.json'), 'utf8')) }));
}

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const src = path.join(from, entry.name);
    const dst = path.join(to, entry.name);
    if (entry.isDirectory()) copyDir(src, dst);
    else fs.copyFileSync(src, dst);
  }
}

export function createFromTemplate(name, title, templateName = 'dashboard') {
  const known = listTemplates().map((t) => t.name);
  if (!known.includes(templateName)) throw new Error(`Unknown template "${templateName}". Available: ${known.join(', ') || '(none)'}.`);
  if (!fs.existsSync(path.join(SCAFFOLD_DIR, 'template', 'src'))) {
    throw new Error('No scaffold yet. Export any page from your Grafana stack, then run:\n  node tools/gpages.mjs scaffold <that.page.json>\n  node tools/gpages.mjs setup');
  }
  const dir = pageDir(name);
  if (fs.existsSync(dir)) throw new Error(`pages/${name} already exists.`);
  const source = path.join(TEMPLATES_DIR, templateName);
  copyDir(source, dir);
  fs.rmSync(path.join(dir, 'template.json'));

  // The host-provided entry (main.tsx) and asset typings come from the scaffold, so they match the SDK.
  const scaffoldSrc = path.join(SCAFFOLD_DIR, 'template', 'src');
  for (const file of fs.readdirSync(scaffoldSrc)) {
    const target = path.join(dir, 'src', file);
    if (!fs.existsSync(target)) fs.copyFileSync(path.join(scaffoldSrc, file), target);
  }
  const assets = path.join(dir, 'src', 'assets.d.ts');
  const text = fs.existsSync(assets) ? fs.readFileSync(assets, 'utf8') : '';
  if (!text.includes("'*.css'")) fs.writeFileSync(assets, text + "declare module '*.css';\n");

  writePageMeta(name, { title });
}
