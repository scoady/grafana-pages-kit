---
name: pages-traps
description: >-
  Short list of what breaks Grafana Pages and how to fix it fast: sandbox limits, forms, storage, queries
  returning zero, missing sources, private packages, size. Use when a page renders blank, queries show 0 or
  nothing, an import is rejected, or before declaring a page done.
---

# Traps, in the order they bite

| Symptom | Cause | Fix |
|---|---|---|
| Blank page, console error about `forms` | `<form onSubmit>`; the sandbox has no `allow-forms` | `type="button"` + `onClick`, `onKeyDown` for Enter |
| `fetch` fails | Page is a sandboxed iframe with an opaque origin and no network | Use bindings (`useQuery`), `grafana.mcp`, or `grafana.actions`. Never `fetch` |
| `localStorage` throws | Not available | `grafana.userStorage` (per viewer, per draft) or `useUrlState` |
| "binding is not declared" | `useQuery('x')` but no `x` in `pages.bindings.json` | Add it (file must exist, `{}` if empty) |
| A number shows `0` while loading | Rendered before `state === 'done'` | Branch on `state` first |
| Value empty after a scrape gap | Instant read of one sample | Range query + last point, or `last_over_time(m[$__range])` |
| Imported page has no data | Placeholder or wrong `datasourceUid` | Real UID from Grafana; never invent one |
| Sources panel warns | Live data without `data-page-sources` | Tag the element with every binding it uses |
| `GrafanaPanel` blank locally | Local host cannot render panel plugins | Expected; verify in Grafana after import |
| Import rejected / too big | Over the size limit, or a dependency Grafana's build lacks | Page code may import only what the scaffold lockfile has. No new packages |
| `pnpm install` 404s on `@grafana-design/*` | Those packages are only on Grafana's private registry | Normal here: setup links local shims. Set `GRAFANA_NPM_TOKEN` only if you have registry access |
| Assistant call times out | `useInlineAssistant` has no tools and a 125 s cap | Shorter prompt; precompute what it needs in the page |
| Fixed-position element misplaced | `position: fixed` inside a transformed parent | Move it out of the transformed element |

## Done means

- `gpages check` passes, `gpages shot` looks right in dark **and** light, no console errors.
- Loading, empty and error states each exist and were seen.
- Every live number is tagged with `data-page-sources`.
- Fixtures contain only invented data. `gpages pack` secret scan is clean.
- Imported as a draft and checked with real data before anyone is told it is ready.

Exact schema, limits and SDK details: `vendor/grafana-gcx/claude-plugin/skills/grafana-pages/`.
