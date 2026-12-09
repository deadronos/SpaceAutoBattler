# Configuration Parameters — current implementation

The rewrite branch uses a small, explicit configuration surface focused on world scale and rendering defaults. Most gameplay values live in code (with TypeScript types) to keep behavior deterministic and discoverable.

## World configuration (`src/game/config/world.ts`)

These values are defined in `src/game/config/world.ts` and re-exported through the `src/game/config.ts` barrel (which also re-exports `aiConfig`, `spawn`, and validation modules).

- `WORLD_SIZE` — length of the cubic world edge (default: 8000). The world is centered at the origin.
- `WORLD_HALF` — `WORLD_SIZE / 2` (±4000 with defaults).
- `WORLD_BOUNDS_MARGIN` — small inward margin used by clamping.
- `clampToWorld(v)` — clamps a position `{x,y,z}` to stay within the world cube.
- `CAMERA_DEFAULTS` — far/near, fov, and default camera position tuned for the large world.
- `FOG_DEFAULTS` — fog start/end tuned for deep-space look at the chosen scale.

Usage example:

```ts
import { WORLD_SIZE, clampToWorld } from '@/game/config';

// Move an object then keep it inside bounds
pos.addScaledVector(dir, speed * dt);
clampToWorld(pos);
```

## Rendering helpers

`src/components/Battlefield.tsx` integrates `@react-three/drei`:

- `OrbitControls` — orbit/pan/zoom around origin with sensible min/max distances.
- `Grid` — debug-only: the dev grid/axes overlay is `DevGridAndAxes` in `src/components/Battlefield.tsx`, mounted only when `showDevGrid` is enabled (sized around `WORLD_SIZE`). It is not part of the default scene.

These can be tuned directly in `Battlefield.tsx` if the world size is changed.

## Ship stats/scales

`SHIP_STATS` is defined in `src/data/shipStats.ts` and re-exported from `src/game/ships.ts`. Each hull file in `src/data/ships/` sets its own `stats.scale` (fighter is smallest, carrier largest), which drives rendering, muzzle/turret offsets, and the gameplay hit radius (`scale * 0.9 + projectile radius`). `spawnShip` creates a hull-proportional capsule collider: `halfHeight = 0.8 * scale`, `radius = 0.6 * scale`. Projectile impacts use swept segment-sphere tests between the previous and current projectile positions, so fast projectiles cannot tunnel through a hull between ticks.

---

Legacy docs that referenced broader configs (AI behavior, separation, etc.) are archived. When reintroducing runtime-tunable parameters, prefer a single config module and add minimal unit tests demonstrating the effect of the parameter on behavior.

## Motion troubleshooting

- **dt spikes / low frame rate** — the motion system integrates at a fixed `simulation.step` (default `1/20`). When render frames stall, interpolation can no longer hide the gap. Enable the `__SAB.tick` helper (or lower the render lerp factors in `src/config/renderer.ts`) to keep the simulation advancing deterministically during diagnostics.
- **Teleporting ships** — large positional deltas usually mean the teleport threshold is too low or `clampToWorld` is clipping ships every frame. Confirm ship stats use sensible `maxSpeed` and `teleportDistance`, then check for stale AI commands that flip targets every tick.
- **Target flip-flop** — aggressive AI retargeting can cause oscillating headings that look like jitter. Use the motion spec defaults for angular acceleration/damping and inspect AI scorer thresholds; high aggression with low patience tends to thrash.
