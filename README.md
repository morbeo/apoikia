# Apoikia

A voxel colony and logistics game in the browser: settle a shard of land floating in space. You never steer
anyone; you place buildings, lay roads, set priorities and reshape the ground, and colonists and porter
machines do the rest. Ten goals lead from the first stalk cutter to opening the Skygate. The colony is
saved in the browser. `?seed=42` lands on that shard.

Play it at https://morbeo.github.io/apoikia/

- **Roads**: each stretch between two posts has one porter carrying one good at a time; a busy one gets
  a second. More posts and second routes move more. **Traffic** (`T`) colours roads by queue.
- **Priorities**: low/normal/high per building; in **Goods** (`G`) the haul order, a store target per good
  and a 0–10 share per consumer (0 = never). **Crew** (`C`) sets builders and diggers and lists what is held up.
- **Terraforming** (`F`): raise, lower or level; diggers carry it out. Lowering gives soil, raising uses it,
  and painting past the edge makes new land. Bloomers turn water into living moss, which speeds up
  glasshouses and stalks and unlocks the Skygate.
- **Biomes**: eight kinds of country, about five to a shard, each with its own ground, landforms, plants
  and a trait (faster smelters on an Ember Scar, double moss in a Spore Meadow, and so on). Point at the
  ground to see it. They are defined in `src/biomes.ts`.
- **Turning**: `R` or **Rotate** turns a building a quarter while you place it; **Rotate** in its panel
  turns a standing one and its road follows.
- **Sandbox**: tick it in the menu before landing on a new shard. Building and digging are free and
  instant, all land is yours and there are no meteors; the Goods panel can add goods to haul.
- **Guide**: goals, tips and explanations can be turned off on the goal card or in the menu. The choice
  is remembered. Reasons why something can't be built always show.
- **Dragging**: drag a building from the build menu onto the ground, or with the road tool drag from where a
  road starts to where it ends. Clicking works too.
- **Phones** get a compact layout, upright and sideways: goods you have none of are left out, the goal folds
  to one line (tap to open) and one button steps through the speeds.
- Drag to move, right-drag or `Q`/`E` to turn, wheel to zoom, `Space` and `1`–`3` for speed, `B` build,
  `R` road, `P` post, `X` demolish. On touch: one finger moves, two turn and zoom.

## Develop

```sh
npm install
npm run dev          # http://localhost:5173
npm test             # unit tests, including full scripted games
npm run lint
npm run test:e2e     # browser test (first run: npx playwright install chromium)
npm run build        # static build in dist/, works under any path
```

Every push to `master` runs lint and tests, then deploys to GitHub Pages.

`src/sim.ts` is a deterministic simulation with no DOM or three.js; `defs.ts`
holds every recipe and cost; `autoplay.ts` is a scripted player that the tests use to check that seeds
can be won after a balance change.
