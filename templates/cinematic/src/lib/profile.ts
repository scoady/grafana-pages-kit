import type { Frame } from '@grafana/pages';

/** One function in the call tree. a0/a1 are its angular span as fractions of a full turn. */
export interface Node {
  name: string;
  value: number; // samples passing through (self + children)
  self: number; // samples spent in this function itself
  depth: number;
  parent?: Node;
  children: Node[];
  a0: number;
  a1: number;
}

const field = (frame: Frame, names: string[]) => frame.fields.find((f) => names.includes(f.name.toLowerCase()));

/**
 * Build the call tree from a Grafana flame-graph frame: one row per node in depth-first
 * order with `level` (depth), `value`, `self` and `label`. Returns undefined for anything else.
 */
export function buildTree(frames: Frame[]): Node | undefined {
  const frame = frames.find((f) => field(f, ['level', 'depth']) && field(f, ['value']));
  if (!frame) return undefined;
  const level = field(frame, ['level', 'depth'])!.values as unknown[];
  const value = field(frame, ['value'])!.values as unknown[];
  const self = field(frame, ['self'])?.values as unknown[] | undefined;
  const label = field(frame, ['label', 'name'])?.values as unknown[] | undefined;

  let root: Node | undefined;
  const stack: Node[] = [];
  for (let i = 0; i < level.length; i++) {
    const depth = Number(level[i]);
    const node: Node = {
      name: String(label?.[i] ?? 'unknown'),
      value: Number(value[i]) || 0,
      self: self ? Number(self[i]) || 0 : -1,
      depth,
      children: [],
      a0: 0,
      a1: 1,
    };
    if (depth === 0) {
      if (root) continue; // ignore extra roots
      root = node;
    } else {
      const parent = stack[depth - 1];
      if (!parent) continue;
      node.parent = parent;
      parent.children.push(node);
    }
    stack[depth] = node;
    stack.length = depth + 1;
  }
  if (!root || root.value <= 0) return undefined;

  const layout = (n: Node) => {
    if (n.self < 0) n.self = Math.max(0, n.value - n.children.reduce((s, c) => s + c.value, 0));
    let cursor = n.a0;
    for (const c of n.children) {
      c.a0 = cursor;
      c.a1 = cursor + ((n.a1 - n.a0) * c.value) / n.value;
      cursor = c.a1;
      layout(c);
    }
  };
  layout(root);
  return root;
}

export const walk = (n: Node, fn: (n: Node) => void) => {
  fn(n);
  n.children.forEach((c) => walk(c, fn));
};

export const pathOf = (n: Node): string[] => (n.parent ? [...pathOf(n.parent), n.name] : [n.name]);

export interface Shot {
  node: Node;
  title: string;
}

/**
 * Plan the film: everything at once, then down the hottest path, then the single
 * function where the most time is actually spent. At most `count` shots.
 */
export function planShots(root: Node, count = 8): Shot[] {
  const shots: Shot[] = [{ node: root, title: 'EVERYTHING AT ONCE' }];
  let hot = root;
  while (hot.children.length && shots.length < count - 1) {
    hot = hot.children.reduce((a, b) => (b.value > a.value ? b : a));
    shots.push({ node: hot, title: shots.length === 1 ? 'THE HOT SUBSYSTEM' : 'FOLLOWING THE HOTTEST PATH' });
  }
  let top = root;
  walk(root, (n) => {
    if (n.self > top.self) top = n;
  });
  if (!shots.some((s) => s.node === top)) shots.push({ node: top, title: 'WHERE THE TIME LANDS' });
  else shots[shots.length - 1].title = 'WHERE THE TIME LANDS';
  return shots;
}

/** A stable colour for a function name. */
export function hue(name: string): number {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) % 360;
  return h;
}
