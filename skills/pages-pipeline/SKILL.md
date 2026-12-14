---
name: pages-pipeline
description: >-
  The local loop for building a Grafana Cloud Page with `gpages`: create from a template, preview with fixtures
  or live data, type-check, screenshot, pack, and import into the stack as a draft. Use whenever the user wants
  to make, change, preview or ship a Grafana Page from this repository, or asks "how do I get this into Grafana".
---

# Pages pipeline (local first)

Everything runs on this machine. Grafana only builds the final page; you never need a cloud runner to iterate.

## One-time

1. **Scaffold.** Export any page from the stack with the page's Export action (it gives a `.page.json`), then:
   ```
   node tools/gpages.mjs scaffold path/to/that.page.json
   node tools/gpages.mjs setup
   ```
   `scaffold` copies the SDK and styles the stack builds with; `setup` installs dependencies (needs Node 20+).
2. Optional live data: copy `.env.example` to `.env` and set `GRAFANA_URL` and a read-only `GRAFANA_TOKEN`.

## Every page

```
node tools/gpages.mjs templates                       # dashboard | cinematic
node tools/gpages.mjs new checkout-health --template dashboard --title "Checkout health"
node tools/gpages.mjs dev checkout-health --open      # rebuilds on save; host at http://127.0.0.1:9930
```

Edit `pages/<name>/src/App.tsx`, `page.css`, `pages.bindings.json`, and the files in `fixtures/`.
In the host: switch light/dark, change the time range, toggle **Fixtures / Live**, watch the **Bridge log**
to see every query and Assistant call the page makes.

## Before you hand it over

```
node tools/gpages.mjs check checkout-health      # strict TypeScript against the SDK
node tools/gpages.mjs shot  checkout-health      # dist/checkout-health.png (also --theme light)
node tools/gpages.mjs pack  checkout-health      # dist/checkout-health.page.json + secret scan
```

`shot` can press buttons first: `--click "Next shot,Next shot" --wait 2000 --suffix -s3`.

## Into Grafana

- **By hand (simplest):** use the Pages "Import page" dialog and choose `dist/<name>.page.json`. It arrives as an unpublished draft.
  Open it, confirm queries return data on your datasources, then publish from the UI when you are happy.
- **With gcx:** see `vendor/grafana-gcx/claude-plugin/skills/grafana-pages/SKILL.md`
  (`gcx pages drafts create / push / snapshot / publish`). Only publish when the user asks.

## Real data

Bindings need a real `datasourceUid`. Never guess one: find it in Grafana (Connections > Data sources, the UID is in
the URL), or `gcx datasources list`. Replace the `<...-datasource-uid>` placeholders in `pages.bindings.json`,
then switch the host to **Live**. Fixtures stay as the offline and test data.

## Rules

- Fixtures and sample text use invented data only (acme-corp, `checkout`, `cart`). No customer names or numbers.
- Do not publish or share without the owner saying so. Imports stay drafts.
- Run `pack` and read its secret-scan line before the file leaves your machine.
