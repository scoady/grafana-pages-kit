# Local shims for private @grafana-design packages

The Pages scaffold depends on `@grafana-design/*`, which Grafana publishes only to its private
npm registry (setup reads its address from your scaffold's lockfile, or `GRAFANA_NPM_REGISTRY`). When `setup` runs without
`GRAFANA_NPM_TOKEN`, these shims stand in for them so pages build and preview locally.

They only affect the local preview. The exported page keeps the real dependencies, and Grafana
builds it with the real packages on import.

- `theme-providers`: the color-mode and portal providers the Pages SDK uses. Behaviour matches what the SDK needs.
- `design-tokens`: `tokens.css` is empty. Grafana design-token CSS variables are missing in preview, so style
  packs (`--style-*`) and `@grafana/ui` theming still work, but raw `--grafana-*` token variables do not.
- `fonts`, `icons`, `components`: empty. Importing a named export from them fails the local build with a
  clear "No matching export" error. Set `GRAFANA_NPM_TOKEN` and rerun setup for full fidelity.
