---
name: pages-dashboard
description: >-
  Build a dashboard-style Grafana Page: KPI tiles, trends, a service picker, a time range, and an Assistant
  summary, from the `dashboard` template. Use when the user wants a simple overview, status or report page
  with live Grafana data.
---

# Dashboard-style page

Start from the template; do not start blank.

```
node tools/gpages.mjs new my-overview --template dashboard --title "My overview"
node tools/gpages.mjs dev my-overview --open
```

## What you get

| Piece | Where | What to change |
|---|---|---|
| 3 KPI tiles (value, change, sparkline) | `Tile` in `App.tsx` | label, `binding`, `format`, `badUp` |
| Bar list by service | `byService` section | the grouping label (`service_name`) |
| Service picker in the URL | `useUrlState('service', ...)`, `SERVICES` | your service names |
| Time range | `<TimeRangePicker />` | nothing; every query follows it |
| Assistant summary | `useInlineAssistant` | `systemPrompt` and what you pass in `prompt` |
| Queries | `pages.bindings.json` | `expr`, `datasourceUid` |

## The pattern for any new tile

1. Add a binding (official schema; never invent a UID):
   ```json
   "saturation": {
     "title": "CPU saturation",
     "datasourceUid": "<prometheus-datasource-uid>",
     "query": { "expr": "avg(rate(container_cpu_usage_seconds_total{service=~\"${service}\"}[$__rate_interval]))", "range": true }
   }
   ```
2. Add a fixture `fixtures/saturation.json`: an array of frames, same shape as the others
   (`Time` field + `Value` number field with `labels`).
3. Render it with `<Tile label="CPU" binding="saturation" format={...} service={service} />`.

`${service}` is filled from `useQuery(binding, { variables: { service } })`. `$__rate_interval` and `$__range` follow the page range.

## Rules that keep a dashboard honest

- `state === 'loading'` shows a loading state, never `0` or "No data". `done` with no frames means no data.
- Keep the previous value on screen if a refresh errors; show the error next to it.
- Mark every element that shows live data: `data-page-sources='["binding"]'` (all bindings a derived value uses).
  This is what lets viewers click a number and see its query.
- Instant-style values (a single latest number): use a range query and take the last point, or
  `last_over_time(metric[$__range])`. Do not rely on one instant sample across a scrape gap.
- For a real chart, `GrafanaPanel` (`<GrafanaPanel binding="requestRate" pluginId="timeseries" />`) renders Grafana's own
  panel. **It does not render in the local host**, so the template draws its own SVG sparklines and bars.
  Add `GrafanaPanel` for the final version, and check it in Grafana after importing.
- Max 32 bindings per page. Keep the queries needed on load light.
