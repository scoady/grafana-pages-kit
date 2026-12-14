---
name: pages-cinematic
description: >-
  Build a cinematic Grafana Page: live data played as a short narrated film with camera moves, shots and an
  Assistant explanation button, from the `cinematic` template (a profile sunburst). Use when the user wants a
  presentable, story-like page rather than a dashboard, or wants to adapt the profile film to other data.
---

# Cinematic page

A cinematic is a dashboard with a director. The data is live; the page decides what to look at, in what order,
and says why.

```
node tools/gpages.mjs new profile-film --template cinematic --title "Profile film"
node tools/gpages.mjs dev profile-film --open
```

## How the template is built

| Layer | File | Job |
|---|---|---|
| Data | `pages.bindings.json` → `profile` | Pyroscope CPU profile as a flame-graph frame |
| Model | `src/lib/profile.ts` `buildTree` | rows (`level`, `value`, `self`, `label`) → call tree with angular spans |
| Script | `planShots` | the film: whole profile → down the hottest path → where time lands |
| Camera | `App.tsx` canvas loop | eases the view (angle span + depth) to each shot's node |
| Extras | particles | one dot per sample, flowing out to where it was spent |
| Narration | caption block | `SHOT n OF N`, node, % flowing through, % stopping here, one italic line |
| Why | `useInlineAssistant` | "Explain this shot" asks the Assistant about the current shot |

Fixtures: `fixtures/profile.json` is a synthetic tree (invented function names) so it plays offline.

## Making it yours

- **Different profile type or service:** edit `profileTypeId` / `labelSelector` in the binding and `SERVICES`.
  Confirm the query model against your Pyroscope datasource (`gcx` or Explore > Profiles); the template's field
  names follow the datasource's flame-graph frame.
- **Different shots:** change `planShots` (pick any nodes) and the titles. 6 to 8 shots at about 5 s each reads well.
- **Different data entirely** (traces, an incident timeline, a deploy history): keep the structure and swap the model:
  1. a binding + fixture, 2. a function that turns frames into "things the camera can look at",
  3. `planShots` that orders them, 4. a draw loop that eases between them.
- **Timing:** `SHOT_MS` per shot; camera move is 1.6 s with `ease`.

## Cinematic rules

- Respect `prefers-reduced-motion`: the template does not auto-play, drops particles and jumps the camera. Keep that.
- Always provide controls (prev, play/pause, next, dots). A film nobody can pause is a screensaver.
- Every shot says something specific from the data (a percentage, a name). No filler captions.
- Canvas drawing must be cheap: skip slivers (`t1 - t0 < 0.01`), cap particles (~500), size by `devicePixelRatio`.
- Tag the stage `data-page-sources='["profile"]'` so viewers can inspect the query.
- Test with `gpages shot <name> --click "Next shot,Next shot" --wait 2000` and look at the picture.

## Porting to a game engine

The same film (tree → shots → camera) maps to a level sequence: one camera cut per shot, nodes as arcs of
instanced meshes, sample particles as a Niagara system. Keep the shot list in data, not hard-coded.
