#!/usr/bin/env node
// Copy this kit's skills (ours + the vendored Grafana gcx skills) into a Claude Code skills folder.
//   node tools/install-skills.mjs            -> ./.claude/skills   (this project)
//   node tools/install-skills.mjs --global   -> ~/.claude/skills   (every project)
//   node tools/install-skills.mjs --ours     -> only our four skills
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT } from './lib/paths.mjs';

const argv = process.argv.slice(2);
const target = argv.includes('--global') ? path.join(os.homedir(), '.claude', 'skills') : path.join(ROOT, '.claude', 'skills');
const sources = [path.join(ROOT, 'skills')];
if (!argv.includes('--ours')) sources.push(path.join(ROOT, 'vendor', 'grafana-gcx', 'claude-plugin', 'skills'));

function copy(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const s = path.join(from, e.name), d = path.join(to, e.name);
    e.isDirectory() ? copy(s, d) : fs.copyFileSync(s, d);
  }
}

let n = 0;
for (const dir of sources) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!e.isDirectory() || !fs.existsSync(path.join(dir, e.name, 'SKILL.md'))) continue;
    copy(path.join(dir, e.name), path.join(target, e.name));
    console.log(`  ${e.name}`);
    n++;
  }
}
console.log(`Installed ${n} skills into ${target}`);
