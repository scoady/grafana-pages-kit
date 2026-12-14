import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const PAGES_DIR = path.join(ROOT, 'pages');
export const LOCAL_DIR = path.join(ROOT, '.local');
export const SCAFFOLD_DIR = path.join(ROOT, 'scaffold');
export const SDK_DIR = path.join(SCAFFOLD_DIR, 'packages', 'pages-sdk');

const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
export function pageDir(name) {
  if (!NAME.test(name)) throw new Error(`Page names use lowercase letters, digits and dashes: got "${name}".`);
  return path.join(PAGES_DIR, name);
}
