#!/usr/bin/env node
// gpages: author Grafana Pages locally, without the hosted sandbox build.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { ROOT, SCAFFOLD_DIR, LOCAL_DIR, pageDir } from './lib/paths.mjs';
import { installScaffold, unpackPage, packPage, listPages, readExport, writePageMeta, MAX_EXPORT_BYTES } from './lib/pageexport.mjs';
import { setup } from './lib/setup.mjs';
import { buildOnce, formatMessages } from './lib/build.mjs';
import { scanForSecrets } from './lib/secrets.mjs';
import { createFromTemplate, listTemplates } from './lib/starter.mjs';

const HELP = `gpages: local Grafana Pages authoring

  setup                         Install the scaffold's dependencies on this machine (run once per machine)
  new <name> [--template dashboard|cinematic] [--title "..."]   Create pages/<name> from a template
  templates                     List the available templates
  import <file.page.json> [name]
                                Unpack an exported page into pages/<name> for local editing
  scaffold <file.page.json>     Replace scaffold/ with the scaffold from a newer export, then run setup
  list                          List pages
  dev [name...] [--port 9930] [--open]
                                Local Grafana host with rebuild on save (default: every page)
  build <name>                  One-off local bundle to dist/dev/<name> (checks it compiles)
  check <name>                  Type-check the page against the scaffold SDK (tsc --noEmit)
  pack <name> [--title "..."]   Write dist/<name>.page.json for Grafana's Import page dialog
  shot <name> [--theme light] [--width 1440] [--mode fixtures] [--click "Next shot,..."] [--wait ms] [--suffix -x]
                                Headless screenshot through the local host (Edge or Chrome) -> dist/<name>.png
`;

const args = process.argv.slice(2);
const command = args.shift();
const flag = (name, fallback) => {
  const i = args.indexOf(name);
  if (i === -1) return fallback;
  const value = args[i + 1];
  args.splice(i, 2);
  return value;
};
const bool = (name) => {
  const i = args.indexOf(name);
  if (i === -1) return false;
  args.splice(i, 1);
  return true;
};
const need = (value, what) => {
  if (!value) {
    console.error(`Missing ${what}.\n\n${HELP}`);
    process.exit(2);
  }
  return value;
};
const requireInstall = () => {
  if (!fs.existsSync(path.join(ROOT, 'node_modules', 'esbuild'))) {
    console.error('Dependencies are not installed on this machine. Run: node tools/gpages.mjs setup');
    process.exit(1);
  }
};

function openBrowser(url) {
  const [cmd, cmdArgs] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  spawn(cmd, cmdArgs, { stdio: 'ignore', detached: true }).unref();
}

function reportPack(result) {
  const rel = path.relative(ROOT, result.out);
  console.log(`${rel}: ${Math.round(result.bytes / 1024)} KB, ${result.files} files`);
  if (result.overLimit) console.warn(`note: over ${MAX_EXPORT_BYTES / 1e6} MB. A prior export of 2.3 MB exists, so this is advisory; if Grafana rejects the import, inline fewer assets.`);
  const findings = scanForSecrets(result.out);
  if (findings.length) {
    console.warn('warning: credential-shaped text found. Remove it before importing:');
    for (const f of findings) console.warn(`  ${f.kind} in ${f.file}`);
    process.exitCode = 3;
  } else {
    console.log('Secret scan: no credential-shaped strings found (pattern check, not a guarantee).');
  }
  console.log('Import it in Grafana: Assistant > Pages > Import page. It arrives as an unpublished draft.');
}

async function main() {
  switch (command) {
    case 'setup':
      setup();
      break;
    case 'scaffold': {
      const file = need(args[0], 'an exported .page.json');
      const count = installScaffold(path.resolve(file));
      console.log(`Installed ${count} scaffold files into scaffold/. Run: node tools/gpages.mjs setup`);
      break;
    }
    case 'new': {
      const title = flag('--title');
      const name = need(args[0], 'a page name');
      const template = flag('--template') ?? 'dashboard';
      createFromTemplate(name, title ?? name, template);
      console.log(`Created pages/${name} from the "${template}" template. Run: node tools/gpages.mjs dev ${name}`);
      break;
    }
    case 'templates': {
      for (const t of listTemplates()) console.log(`${t.name.padEnd(12)} ${t.summary}`);
      break;
    }
    case 'import': {
      const file = path.resolve(need(args[0], 'an exported .page.json'));
      const name = args[1] ?? path.basename(file).replace(/\.page\.json$/i, '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '');
      const data = readExport(file);
      const scaffold = JSON.parse(fs.readFileSync(path.join(SCAFFOLD_DIR, 'package.json'), 'utf8'));
      if (data.source.files['package.json'] && data.source.files['package.json'] !== JSON.stringify(scaffold, null, 2) + '\n' &&
          JSON.stringify(JSON.parse(data.source.files['package.json'])) !== JSON.stringify(scaffold)) {
        console.warn('note: this export was built on a different scaffold. To adopt it: node tools/gpages.mjs scaffold ' + args[0]);
      }
      const count = unpackPage(file, name);
      fs.mkdirSync(path.join(pageDir(name), 'fixtures'), { recursive: true });
      console.log(`Unpacked ${count} files into pages/${name}. Add fixtures in pages/${name}/fixtures/ or use Live data.`);
      break;
    }
    case 'list':
      for (const name of listPages()) console.log(name);
      break;
    case 'dev': {
      requireInstall();
      const port = Number(flag('--port', '9930'));
      const open = bool('--open');
      const { startServer } = await import('./lib/server.mjs');
      const server = await startServer({ pages: args, port });
      if (open) openBrowser(server.address + (args[0] ? `?page=${args[0]}` : ''));
      const stop = async () => {
        await server.close();
        process.exit(0);
      };
      process.on('SIGINT', stop);
      process.on('SIGTERM', stop);
      break;
    }
    case 'build': {
      requireInstall();
      const name = need(args[0], 'a page name');
      const result = await buildOnce(name);
      if (result.errors.length) {
        console.error(formatMessages(result.errors));
        process.exit(1);
      }
      console.log(`Built dist/dev/${name} in ${result.ms} ms (${result.warnings.length} warnings).`);
      break;
    }
    case 'check': {
      requireInstall();
      const name = need(args[0], 'a page name');
      const dir = pageDir(name);
      fs.mkdirSync(LOCAL_DIR, { recursive: true });
      const config = path.join(LOCAL_DIR, `tsconfig.${name}.json`);
      const rel = (p) => path.relative(LOCAL_DIR, p).split(path.sep).join('/');
      const scaffoldConfig = JSON.parse(fs.readFileSync(path.join(SCAFFOLD_DIR, 'tsconfig.json'), 'utf8'));
      fs.writeFileSync(config, JSON.stringify({
        compilerOptions: { ...scaffoldConfig.compilerOptions, noEmit: true },
        include: [rel(path.join(dir, 'src')), rel(path.join(SCAFFOLD_DIR, 'packages', 'pages-sdk', 'src'))],
      }, null, 2));
      const require = createRequire(path.join(ROOT, 'package.json'));
      const tsPkg = path.dirname(require.resolve('typescript/package.json'));
      const pkg = JSON.parse(fs.readFileSync(path.join(tsPkg, 'package.json'), 'utf8'));
      const bin = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin?.tsc ?? Object.values(pkg.bin ?? {})[0];
      const result = spawnSync(process.execPath, [path.join(tsPkg, bin), '-p', config], { stdio: 'inherit', cwd: ROOT });
      if (result.status === 0) console.log(`Type check passed for ${name}.`);
      process.exit(result.status ?? 1);
      break;
    }
    case 'pack': {
      const title = flag('--title');
      const name = need(args[0], 'a page name');
      if (title) writePageMeta(name, { title });
      reportPack(packPage(name, { title }));
      break;
    }
    case 'shot': {
      requireInstall();
      const name = need(args[0], 'a page name');
      const { screenshot } = await import('./lib/shot.mjs');
      await screenshot(name, {
        theme: flag('--theme', 'dark'), width: Number(flag('--width', '1440')), height: Number(flag('--height', '900')),
        mode: flag('--mode', 'fixtures'), port: Number(flag('--port', '9931')),
        click: flag('--click'), wait: Number(flag('--wait', '0')), suffix: flag('--suffix'),
      });
      process.exit(process.exitCode ?? 0);
      break;
    }
    default:
      console.log(HELP);
      if (command && command !== 'help' && command !== '--help') process.exitCode = 2;
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
