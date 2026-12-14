# Vendored: Grafana gcx skills

Verbatim copies of the Claude Code plugin shipped with the public `grafana/gcx` repository. Nothing in this
folder is edited; it exists so the kit works offline and so the official wording is next to ours.

| | |
|---|---|
| Upstream | https://github.com/grafana/gcx (`claude-plugin/`) |
| Pinned commit | `5e13490685328aa0f5356987e228f29fbd686a46` |
| Plugin version | 1.11.0 |
| License | Apache-2.0 (see `LICENSE`) |

## What is here

| Skill | Use it for |
|---|---|
| `grafana-pages` (+ `references/data.md`, `references/runtime.md`) | **The format and schema reference for Pages**: project layout, SDK, bindings, bridge, limits. |
| `gcx`, `setup-gcx` | The `gcx` CLI itself and getting it authenticated against a stack. |
| `gcx-observability`, `gcx-demo` | Wider observability workflows. Not needed for Pages. |

Our skills in `../../skills/` lean on `grafana-pages` for exact schema and on this repo's `gpages` tool for the
loop. Where the two differ, the stack's own behaviour wins; tell us and we will update the kit.

## Updating

Re-download the same paths at a newer commit, replace this folder, and change the commit and version above.
