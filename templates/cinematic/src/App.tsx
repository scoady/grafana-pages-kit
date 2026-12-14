import { useEffect, useMemo, useRef, useState } from 'react';
import { useInlineAssistant, usePageContext, useQuery, useUrlState } from '@grafana/pages';
import { buildTree, hue, pathOf, planShots, walk, type Node } from './lib/profile';
import './page.css';

const SERVICES = ['checkout', 'cart', 'search', 'auth']; // replace with your services
const SHOT_MS = 5500;
const RINGS = 7; // rings visible around the focused node
const PARTICLES = 520;

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const pct = (x: number) => `${(x * 100).toFixed(x >= 0.1 ? 0 : 1)}%`;
const reduced = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

interface View { a0: number; a1: number; d0: number }
interface Particle { node: Node; phase: number; speed: number; u: number; jitter: number }

export function App() {
  const { colorMode } = usePageContext();
  const [service, setService] = useUrlState('service', SERVICES[0], { description: 'Service to profile', values: SERVICES });
  const profile = useQuery('profile', { variables: { service } });
  const root = useMemo(() => buildTree(profile.frames), [profile.frames]);
  const shots = useMemo(() => (root ? planShots(root) : []), [root]);

  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(() => !reduced());
  const shot = shots[Math.min(index, shots.length - 1)];
  const assistant = useInlineAssistant();

  // Auto-advance while playing; a new profile restarts the film.
  useEffect(() => setIndex(0), [root]);
  useEffect(() => {
    if (!playing || shots.length < 2) return;
    const id = setTimeout(() => setIndex((i) => (i + 1) % shots.length), SHOT_MS);
    return () => clearTimeout(id);
  }, [playing, index, shots.length]);

  // Canvas: the camera eases to each shot's node; particles are samples finding where time is spent.
  const canvas = useRef<HTMLCanvasElement>(null);
  const live = useRef({ shot, colorMode, playing });
  live.current = { shot, colorMode, playing };
  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext('2d');
    if (!el || !ctx || !root) return;
    const nodes: Node[] = [];
    walk(root, (n) => n.self > 0 && nodes.push(n));
    const cum: number[] = [];
    nodes.reduce((s, n, i) => (cum[i] = s + n.self), 0);
    const total = cum[cum.length - 1] || 1;
    const pick = () => {
      const r = Math.random() * total;
      let lo = 0, hi = cum.length - 1;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (cum[mid] < r) lo = mid + 1; else hi = mid; }
      return nodes[lo];
    };
    const particles: Particle[] = reduced() ? [] : Array.from({ length: PARTICLES }, () => ({
      node: pick(), phase: Math.random(), speed: 0.12 + Math.random() * 0.18, u: Math.random(), jitter: Math.random(),
    }));

    let view: View = { a0: 0, a1: 1, d0: 0 };
    let from = view, to = view, shotStart = performance.now(), last = shotStart, lastShot: Node | undefined;
    let raf = 0;
    const fit = () => {
      const dpr = window.devicePixelRatio || 1;
      const { width } = el.getBoundingClientRect();
      el.width = Math.round(width * dpr);
      el.height = Math.round(width * dpr);
      el.style.height = `${width}px`;
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);

    const frame = (now: number) => {
      const { shot, colorMode, playing } = live.current;
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const dark = colorMode !== 'light';
      if (shot && shot.node !== lastShot) {
        lastShot = shot.node;
        from = view;
        to = { a0: shot.node.a0, a1: shot.node.a1, d0: shot.node.depth };
        shotStart = reduced() ? now - 2000 : now;
      }
      const k = ease(Math.min(1, (now - shotStart) / 1600));
      view = { a0: from.a0 + (to.a0 - from.a0) * k, a1: from.a1 + (to.a1 - from.a1) * k, d0: from.d0 + (to.d0 - from.d0) * k };

      const W = el.width, cx = W / 2, R = W / 2 - 4, R0 = R * 0.17, ringW = (R - R0) / RINGS;
      ctx.clearRect(0, 0, W, W);
      const span = view.a1 - view.a0;
      const angle = (a: number) => ((a - view.a0) / span) * Math.PI * 2 - Math.PI / 2;
      const radius = (depth: number) => R0 + (depth - view.d0) * ringW;

      walk(root, (n) => {
        if (n.depth < view.d0 - 0.01 || n.depth > view.d0 + RINGS || n.a1 < view.a0 || n.a0 > view.a1) return;
        const t0 = angle(Math.max(n.a0, view.a0)), t1 = angle(Math.min(n.a1, view.a1));
        if (t1 - t0 < 0.01) return;
        const r0 = radius(n.depth), r1 = r0 + ringW - 1.5;
        const on = shot && (n === shot.node || pathOf(n).join('/').startsWith(pathOf(shot.node).join('/')));
        ctx.beginPath();
        ctx.arc(cx, cx, Math.max(r1, 0), t0, t1);
        ctx.arc(cx, cx, Math.max(r0, 0), t1, t0, true);
        ctx.closePath();
        ctx.fillStyle = `hsl(${hue(n.name)} ${on ? 62 : 38}% ${dark ? (on ? 52 : 30) : (on ? 56 : 78)}% / ${on ? 0.95 : 0.7})`;
        ctx.fill();
      });

      // Particles flow outward from the centre and settle in the ring of the function they were sampled in.
      for (const p of particles) {
        p.phase = (p.phase + dt * p.speed * (playing ? 1 : 0.25)) % 1;
        const n = p.node;
        if (n.a1 < view.a0 || n.a0 > view.a1 || n.depth > view.d0 + RINGS || n.depth < view.d0) continue;
        const theta = angle(n.a0 + (n.a1 - n.a0) * p.u);
        const r = R0 + (radius(n.depth) - R0 + ringW * (0.2 + 0.6 * p.jitter)) * ease(Math.min(1, p.phase * 1.6));
        ctx.beginPath();
        ctx.arc(cx + Math.cos(theta) * r, cx + Math.sin(theta) * r, 1.6 * (W / 700 + 0.6), 0, Math.PI * 2);
        ctx.fillStyle = dark ? 'rgba(255,255,255,0.75)' : 'rgba(20,20,30,0.7)';
        ctx.fill();
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, [root]);

  const ask = () => {
    if (!shot || !root) return;
    assistant.generate({
      systemPrompt: 'You are a performance engineer. Explain in three short sentences why this function matters in the profile. Use only the numbers given.',
      prompt: `Service ${service}. Call path: ${pathOf(shot.node).join(' > ')}. ${pct(shot.node.value / root.value)} of samples flow through it; ${pct(shot.node.self / root.value)} stop in it.`,
    });
  };
  const go = (i: number) => { setPlaying(false); setIndex((i + shots.length) % shots.length); };

  return (
    <main className="film" data-mode={colorMode}>
      <header>
        <div>
          <p className="eyebrow">Profile film</p>
          <h1>Where the CPU goes</h1>
        </div>
        <label>
          Service
          <select value={service} onChange={(e) => setService(e.target.value)}>
            {SERVICES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
      </header>

      <section className="stage" data-page-sources='["profile"]'>
        {profile.state === 'loading' && <p className="muted">Loading profile…</p>}
        {profile.state === 'error' && <p className="error">{profile.error}</p>}
        {profile.state === 'done' && !root && <p className="muted">No profile data in this range.</p>}
        {root && (
          <>
            <div className="wheel">
              <canvas ref={canvas} aria-label="Sunburst of where CPU time is spent" />
              {shot && (
                <div className="hub">
                  <strong>{pct(shot.node.value / root.value)}</strong>
                  <span>{shot.node === root ? 'of all samples' : shot.node.name}</span>
                </div>
              )}
            </div>
            {shot && (
              <div className="caption" aria-live="polite">
                <p className="shot">SHOT {index + 1} OF {shots.length} · {shot.title}</p>
                <p className="where">{service} · {shot.node.name}</p>
                <p className="nums">{pct(shot.node.value / root.value)} of samples flow through here · {pct(shot.node.self / root.value)} stop here</p>
                <p className="line">
                  {index === 0
                    ? `${service}, CPU profile: each dot is a sample travelling to the function it was taken in.`
                    : pathOf(shot.node).slice(-3).join(' › ')}
                </p>
              </div>
            )}
            <div className="transport">
              <button type="button" onClick={() => go(index - 1)} aria-label="Previous shot">‹</button>
              <button type="button" onClick={() => setPlaying((p) => !p)}>{playing ? 'Pause' : 'Play'}</button>
              <button type="button" onClick={() => go(index + 1)} aria-label="Next shot">›</button>
              <span className="dots">
                {shots.map((s, i) => (
                  <button type="button" key={i} className={i === index ? 'dot on' : 'dot'} onClick={() => go(i)} aria-label={`Shot ${i + 1}: ${s.title}`} />
                ))}
              </span>
              <button type="button" className="ask" onClick={ask} disabled={assistant.isGenerating}>
                {assistant.isGenerating ? 'Thinking…' : 'Explain this shot'}
              </button>
            </div>
            {assistant.content && <p className="answer">{assistant.content}</p>}
            {assistant.error && <p className="error">{assistant.error.message}</p>}
          </>
        )}
      </section>
    </main>
  );
}
