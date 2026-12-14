import { useInlineAssistant, usePageContext, useQuery, TimeRangePicker, useUrlState } from '@grafana/pages';
import { change, last, latestByLabel, series, sparkPoints } from './lib/frames';
import './page.css';

// Replace with your own services. The selector value feeds ${service} in pages.bindings.json.
const SERVICES = ['.*', 'checkout', 'cart', 'search', 'auth'];

interface TileProps {
  label: string;
  binding: string;
  format: (n: number) => string;
  /** true when a rise is bad (errors, latency) */
  badUp?: boolean;
  service: string;
}

/** One KPI: latest value, change over the range, sparkline. */
function Tile({ label, binding, format, badUp, service }: TileProps) {
  const result = useQuery(binding, { variables: { service } });
  const xs = series(result.frames);
  const now = last(xs);
  const delta = change(xs);
  const worse = delta !== undefined && (badUp ? delta > 0.05 : delta < -0.05);
  return (
    <section className="tile" data-page-sources={JSON.stringify([binding])}>
      <h2>{label}</h2>
      {result.state === 'loading' ? (
        <p className="muted">Loading…</p> // loading is never "0" or "No data"
      ) : result.state === 'error' ? (
        <p className="error">{result.error}</p>
      ) : now === undefined ? (
        <p className="muted">No data in this range</p>
      ) : (
        <>
          <p className="big">{format(now)}</p>
          <p className={worse ? 'delta bad' : 'delta'}>
            {delta === undefined ? '—' : `${delta >= 0 ? '▲' : '▼'} ${Math.abs(delta * 100).toFixed(1)}% over range`}
          </p>
          <svg viewBox="0 0 160 36" preserveAspectRatio="none" className="spark" aria-hidden="true">
            <polyline points={sparkPoints(xs, 160, 36)} fill="none" strokeWidth="2" />
          </svg>
        </>
      )}
    </section>
  );
}

export function App() {
  const { colorMode } = usePageContext();
  const [service, setService] = useUrlState('service', '.*', {
    description: 'Service filter applied to every tile',
    values: SERVICES,
  });
  const byService = useQuery('byService');
  const rows = latestByLabel(byService.frames).sort((a, b) => b.value - a.value);
  const top = rows[0]?.value || 1;
  const assistant = useInlineAssistant();

  const summarise = () =>
    assistant.generate({
      systemPrompt: 'You summarise service health for an on-call engineer in two sentences. Be specific; do not invent numbers.',
      prompt: `Service filter: ${service}. Request rate per service (req/s): ${JSON.stringify(rows)}`,
    });

  return (
    <main className="dash" data-mode={colorMode}>
      <header>
        <div>
          <p className="eyebrow">Service health</p>
          <h1>Overview</h1>
        </div>
        <div className="controls">
          <label>
            Service
            {/* Pages have no <form>: use onChange handlers, never onSubmit. */}
            <select value={service} onChange={(e) => setService(e.target.value)}>
              {SERVICES.map((s) => (
                <option key={s} value={s}>{s === '.*' ? 'All services' : s}</option>
              ))}
            </select>
          </label>
          <TimeRangePicker />
        </div>
      </header>

      <div className="tiles">
        <Tile label="Requests" binding="requestRate" format={(n) => `${n.toFixed(1)}/s`} service={service} />
        <Tile label="Errors" binding="errorRate" format={(n) => `${(n * 100).toFixed(2)}%`} badUp service={service} />
        <Tile label="p95 latency" binding="latencyP95" format={(n) => `${Math.round(n * 1000)} ms`} badUp service={service} />
      </div>

      <section className="card" data-page-sources='["byService"]'>
        <h2>Request rate by service</h2>
        {byService.state === 'loading' && <p className="muted">Loading…</p>}
        {byService.state === 'error' && <p className="error">{byService.error}</p>}
        <ul className="bars">
          {rows.map((row) => (
            <li key={row.label}>
              <span>{row.label}</span>
              <span className="bar" style={{ width: `${(row.value / top) * 100}%` }} />
              <strong>{row.value.toFixed(1)}/s</strong>
            </li>
          ))}
        </ul>
      </section>

      <section className="card">
        <h2>Ask Grafana Assistant</h2>
        <button type="button" onClick={summarise} disabled={assistant.isGenerating || !rows.length}>
          {assistant.isGenerating ? 'Thinking…' : 'Summarise health'}
        </button>
        {assistant.content && <p className="answer">{assistant.content}</p>}
        {assistant.error && <p className="error">{assistant.error.message}</p>}
      </section>
    </main>
  );
}
