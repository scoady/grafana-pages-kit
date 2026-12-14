# Grafana Pages kit

Build a Grafana Cloud Page on your own machine, see it with fake or live data, then drop it into your stack.
No cloud runners, no deploy step. Two starting points:

| Template | You get | Looks like |
|---|---|---|
| `dashboard` | KPI tiles, trend sparklines, service picker, time range, Assistant summary | [docs/dashboard.png](docs/dashboard.png) |
| `cinematic` | A profile played as an 8-shot narrated film: live sunburst, camera moves, an Assistant explanation per shot | [docs/cinematic.png](docs/cinematic.png) |

## Quickstart (10 minutes)

You need Node 20+ and a Grafana Cloud stack with Pages. Windows, macOS or Linux.

```
# 1. Get Grafana's SDK onto your machine: export ANY page from your stack (the page's Export action),
#    then point the kit at the file. This is the exact SDK your stack builds with.
node tools/gpages.mjs scaffold path/to/any.page.json
node tools/gpages.mjs setup

# 2. Make a page from a template and open it
node tools/gpages.mjs new my-overview --template dashboard --title "My overview"
node tools/gpages.mjs dev my-overview --open

# 3. Check it, look at it, package it
node tools/gpages.mjs check my-overview
node tools/gpages.mjs shot  my-overview
node tools/gpages.mjs pack  my-overview     # -> dist/my-overview.page.json
```

Then in Grafana use the Pages **Import page** dialog with `dist/my-overview.page.json`. It arrives as an unpublished
draft: check it with real data, then publish when you are happy.

On macOS/Linux use `./gpages ...` instead of `node tools/gpages.mjs ...`.

## Fixtures first, live data when ready

The local host answers queries from `pages/<name>/fixtures/<binding>.json`, so you can build and screenshot with
no stack at all. To use real data, put your datasource UIDs in `pages/<name>/pages.bindings.json`
(replace `<prometheus-datasource-uid>`; find UIDs under Connections > Data sources, or `gcx datasources list`),
copy `.env.example` to `.env` with a read-only `GRAFANA_URL` and `GRAFANA_TOKEN`, and flip the host to **Live**.

## Use it with Claude Code

```
node tools/install-skills.mjs            # skills for this project
node tools/install-skills.mjs --global   # skills for every project
```

| Skill | Ask it |
|---|---|
| `pages-pipeline` | "make a page", "preview it", "get it into Grafana" |
| `pages-dashboard` | "an overview page for the checkout service" |
| `pages-cinematic` | "turn this into a cinematic", "adapt the profile film to my data" |
| `pages-traps` | "why is this blank / showing 0 / rejected on import" |
| `grafana-pages`, `gcx`, `setup-gcx`, ... | Grafana's own skills, vendored unchanged (below) |

## What is in here

```
tools/            gpages CLI: local host, builder, type check, screenshot, pack, secret scan
templates/        dashboard/ and cinematic/ (each: src, bindings, fixtures)
skills/           our four skills
vendor/grafana-gcx/   Grafana's gcx plugin skills, verbatim, pinned (see VENDORED.md, Apache-2.0)
pages/            your pages (created by `gpages new`)
scaffold/         Grafana's SDK, created by `gpages scaffold` from your own stack (not in git)
```

## Two ways to ship

- **This kit's loop** (above): fastest iteration, no network needed, import by hand.
- **gcx**: `gcx pages drafts create / push / snapshot / publish` builds on the stack directly. Skill:
  `vendor/grafana-gcx/claude-plugin/skills/grafana-pages/`. Use it when you want the stack to build and snapshot for you.

## Good to know

- `@grafana-design/*` packages live on Grafana's private registry. Setup links small local stand-ins so everything
  builds; visuals from those packages look approximate locally and correct in Grafana. Set `GRAFANA_NPM_TOKEN` if
  you have registry access.
- `GrafanaPanel` (Grafana's own panels inside a page) does not render locally; the templates draw their own charts.
- Sample data here is invented. Keep customer names and numbers out of `src/` and `fixtures/`.
