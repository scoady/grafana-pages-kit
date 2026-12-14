// Local stand-in for Grafana's hosted Pages build. It bundles a page with the scaffold's own
// esbuild and SDK, and supplies the virtual modules the hosted build provides
// (grafana-pages:source-bindings, grafana-pages:design, grafana-pages:icons).
// The output is for local preview only: the export ships source, and Grafana rebuilds it on import.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { ROOT, SDK_DIR, pageDir } from './paths.mjs';

const require = createRequire(path.join(ROOT, 'package.json'));
let esbuild;
export function loadEsbuild() {
  if (!esbuild) {
    try {
      esbuild = require('esbuild');
    } catch {
      throw new Error('esbuild is not installed. Run: node tools/gpages.mjs setup');
    }
  }
  return esbuild;
}

export const devOutDir = (name) => path.join(ROOT, 'dist', 'dev', name);

function readJson(file, fallback) {
  if (!fs.existsSync(file)) return fallback;
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
}

/** Folder of Grafana UI's bundled SVG icons (unicons/, mono/, solid/...), found once. */
let iconRoot;
function findIconRoot() {
  if (iconRoot !== undefined) return iconRoot;
  iconRoot = null;
  let ui;
  try {
    ui = path.dirname(require.resolve('@grafana/ui/package.json'));
  } catch {
    return iconRoot;
  }
  const stack = [ui];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    if (entries.some((e) => e.isDirectory() && e.name === 'unicons') &&
        fs.existsSync(path.join(dir, 'unicons', 'angle-double-right.svg'))) {
      iconRoot = dir;
      break;
    }
    for (const e of entries) if (e.isDirectory() && e.name !== 'node_modules') stack.push(path.join(dir, e.name));
  }
  return iconRoot;
}

function iconModule() {
  const rootDir = findIconRoot();
  const icons = {};
  if (rootDir) {
    const stack = [rootDir];
    while (stack.length) {
      const dir = stack.pop();
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) stack.push(full);
        else if (e.name.endsWith('.svg')) {
          icons[path.relative(rootDir, full).split(path.sep).join('/')] = fs.readFileSync(full, 'utf8');
        }
      }
    }
  }
  return `export default ${JSON.stringify(icons)};`;
}

/**
 * pages.design.json -> the startup defaults the SDK expects, or null.
 * Accepts {"style": "<pack id>", "palette"?, "typography"?, "accent"?: {dark, light}}.
 */
function designModule(dir) {
  const declared = readJson(path.join(dir, 'pages.design.json'), null);
  if (!declared) return 'export default null;';
  const index = readJson(path.join(SDK_DIR, 'styles', 'index.json'), []);
  const pack = index.find((entry) => entry.id === declared.style);
  if (!pack) throw new Error(`pages.design.json names unknown style "${declared.style}". See packages/pages-sdk/styles/index.json.`);
  const defaults = {
    palette: declared.palette ?? pack.defaults?.palette ?? 'style-default',
    ...(declared.typography && declared.typography !== pack.defaults?.typography ? { typography: declared.typography } : {}),
    ...(declared.accent ? { accent: declared.accent } : {}),
  };
  return `export default ${JSON.stringify(defaults)};`;
}

function virtualModules(name) {
  const dir = pageDir(name);
  return {
    name: 'grafana-pages-virtual',
    setup(build) {
      build.onResolve({ filter: /^grafana-pages:/ }, (args) => ({ path: args.path, namespace: 'grafana-pages' }));
      build.onLoad({ filter: /.*/, namespace: 'grafana-pages' }, (args) => {
        const watchFiles = [path.join(dir, 'pages.bindings.json'), path.join(dir, 'pages.design.json')];
        if (args.path === 'grafana-pages:source-bindings') {
          const bindings = readJson(path.join(dir, 'pages.bindings.json'), {});
          return { contents: `export default ${JSON.stringify(Object.keys(bindings))};`, loader: 'js', watchFiles };
        }
        if (args.path === 'grafana-pages:design') return { contents: designModule(dir), loader: 'js', watchFiles };
        if (args.path === 'grafana-pages:icons') return { contents: iconModule(), loader: 'js' };
        return { errors: [{ text: `Unknown Grafana Pages virtual module ${args.path}` }] };
      });
    },
  };
}

function indexHtml(title) {
  const safe = String(title).replace(/[<&>"]/g, (c) => ({ '<': '&lt;', '&': '&amp;', '>': '&gt;', '"': '&quot;' })[c]);
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<title>${safe}</title><link rel="stylesheet" href="app.css"></head><body><div id="root"></div>` +
    `<script src="app.js"></script></body></html>\n`;
}

function options(name, { onEnd, minify = false } = {}) {
  const dir = pageDir(name);
  const entry = path.join(dir, 'src', 'main.tsx');
  if (!fs.existsSync(entry)) throw new Error(`pages/${name}/src/main.tsx is missing.`);
  const outdir = devOutDir(name);
  const report = {
    name: 'grafana-pages-report',
    setup(build) {
      let started = 0;
      build.onStart(() => {
        started = Date.now();
      });
      build.onEnd((result) => {
        if (!result.errors.length) {
          // A page without CSS imports gets no app.css; keep the link valid.
          if (!fs.existsSync(path.join(outdir, 'app.css'))) fs.writeFileSync(path.join(outdir, 'app.css'), '');
          const title = readJson(path.join(dir, 'page.json'), {}).title ?? name;
          fs.writeFileSync(path.join(outdir, 'index.html'), indexHtml(title));
        }
        onEnd?.({ name, ms: Date.now() - started, errors: result.errors, warnings: result.warnings });
      });
    },
  };
  return {
    absWorkingDir: ROOT,
    entryPoints: { app: entry },
    outdir,
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2022',
    jsx: 'automatic',
    sourcemap: 'linked',
    minify,
    logLevel: 'silent',
    // Resolve every bare import from the scaffold's install, as the hosted build does.
    nodePaths: [path.join(ROOT, 'node_modules')],
    define: { 'process.env.NODE_ENV': JSON.stringify(minify ? 'production' : 'development'), global: 'globalThis' },
    loader: {
      '.css': 'css', '.woff': 'file', '.woff2': 'file', '.ttf': 'file', '.eot': 'file', '.otf': 'file',
      '.png': 'dataurl', '.jpg': 'dataurl', '.jpeg': 'dataurl', '.gif': 'dataurl', '.webp': 'dataurl', '.svg': 'dataurl',
      '.glsl': 'text', '.txt': 'text', '.md': 'text',
    },
    assetNames: 'assets/[name]-[hash]',
    plugins: [virtualModules(name), report],
  };
}

export function formatMessages(messages) {
  return messages.map((m) => {
    const where = m.location ? `${path.relative(ROOT, m.location.file || '')}:${m.location.line}:${m.location.column} ` : '';
    return `${where}${m.text}`;
  }).join('\n');
}

/** One-off build. Resolves with { errors, warnings, ms }. */
export async function buildOnce(name, { minify } = {}) {
  const { build } = loadEsbuild();
  fs.rmSync(devOutDir(name), { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
  let summary;
  try {
    await build(options(name, { minify, onEnd: (s) => (summary = s) }));
  } catch (error) {
    if (!summary) summary = { name, errors: error.errors ?? [{ text: String(error) }], warnings: [] };
  }
  return summary;
}

/** Rebuilds on every source change; onEnd fires after each build. */
export async function watchPage(name, onEnd) {
  const { context } = loadEsbuild();
  fs.rmSync(devOutDir(name), { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
  const ctx = await context(options(name, { onEnd }));
  await ctx.watch();
  return ctx;
}
