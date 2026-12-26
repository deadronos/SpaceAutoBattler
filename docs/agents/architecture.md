# Architecture & Engine Integration

## Repository Layout

- `src/` — TypeScript application source:
  - `src/app/` — App-level React context and UI Zustand store (`uiStore.ts`)
  - `src/components/` — R3F scene components, HUD, and overlays
  - `src/config/` — Gameplay, quality, postprocessing, and renderer configs
  - `src/game/` — Simulation state, ECS systems, physics, and worker bridge
  - `src/renderer/` — Material registries, loaders/decoders, shaders, camera rig math
  - `src/types/` — Canonical shared TypeScript contracts (`src/types/index.ts`)
  - `src/utils/` — Pure helpers (`rng.ts`, `math.ts`, `tempVectors.ts`, etc.)
  - `src/worker/` — Web Worker simulation host and snapshot emitter
- `test/` — Unit specs (`test/vitest/`, `test/components/`, `test/utils/`, etc.) and Playwright E2E (`test/playwright/`).
- `dist/` — Generated build output (never edit by hand).
- Nested `AGENTS.md` files exist inside major `src/` subdirectories (e.g., `src/game/AGENTS.md`, `src/components/AGENTS.md`, `src/renderer/AGENTS.md`, `src/types/AGENTS.md`) and `test/support/aiScenarioHarness/AGENTS.md` for local rules.

## Hard Boundaries

- Never modify `dist/` artifacts unless explicitly asked.
- Represent runtime state in `GameState` (`src/types/index.ts`); avoid module-level mutable state.
- Import shared contracts from `src/types/index.ts` rather than creating ad-hoc duplicates.
- Use `state.rng` / `src/utils/rng.ts` for all simulation and AI randomness.

## R3F + Rapier3D Update Loop

- By default, Rapier3D runs on the main thread and is stepped from React Three Fiber’s `useFrame`.
- **Worker simulation mode** is opt-in and offloads Rapier + ECS stepping to a Web Worker (`src/worker/simulation.worker.ts`, `src/game/SimulationBridge.ts`), controlled by query flags in `src/game/simulationFeatureFlags.ts`:
  - Default — Runs simulation on the main thread alongside the full main-thread GLTF renderer, shields, turrets, projectiles, and visual effects (no shadow worker is booted).
  - `?sim_worker` — Explicitly enables worker shadow simulation alongside main-thread rendering.
  - `?sim_worker_render` — Enables worker simulation and worker-driven ship rendering.
  - `?sim_worker_render_only` — Renders worker ships only (disables local simulation). `WorkerShipsLayer` mounts cached GLTF hull models, subscribes to roster diffs (`bridge.subscribeRoster`) instead of rebuilding per frame, supports click-to-select and smooth transform interpolation, and `WorkerCombatVfxLayer` consumes subscriber-gated combat event batches (projectiles, explosions, shield ripples).
  - `?sim_main_thread` — Forces main-thread simulation even if worker query flags are present.
  - `?sim_worker_debug` — Enables worker debug logging.
  - In shared mode, the worker publishes one of two transform pages with an atomic ownership flag. The bridge holds that page until the next snapshot arrives, and the worker skips publication when both pages are held. In transfer mode, staging buffers carry only updated occupied slots and are recycled when replaced. `SimulationBridge` forwards `paused`, `timeScale`, `matchMode`, `reset`, `spawnShip`, and custom fleet commands to the worker, and gates worker combat-event packing/buffering behind active subscribers (`subscribeCombatEvents`) so shadow mode never accumulates unread queues.
  - Every snapshot also carries the worker's match lifecycle (`phase`, `winner`, `endedAtTick`, `hasCombatants`) and ship created/destroyed diffs. `SimulationBridge` keeps the latest match copy plus per-team ship counts derived from the tracked ships, notifies subscribers only when values change, and `useWorkerMatch` / `useWorkerShipCounts` expose them through `useSyncExternalStore` so the HUD can render results and fleet strength while the main thread owns a render-only state.
- Keep simulation state and rendering decoupled via ECS (Miniplex) and `GameState`.
- Shield bubbles stay mounted and update visibility, opacity, ripple uniforms, and hull tint directly from simulation data. Ripple uniforms are repacked when the queue or shader material changes.
- The HUD health collector projects ships and publishes DOM overlay snapshots at up to 30 Hz while enabled. Individual overlays skip React renders when their displayed inputs match.
- Ship and turret kinematic transforms are snapshotted into a per-state numeric batch and applied in enqueue order before Rapier steps. Collision queries reuse per-state buffers while preserving cell traversal order.
- The sensor broadphase repopulates the same grid instance each tick and updates its adaptive cell size in place when it changes by more than 0.001 units. Turret targeting indexes ships and interceptable projectiles, and resolves ties in ECS query order. Projectile damage builds the reverse AI target index at the first kill in each collision pass.
- Projectile collision resolution sweeps the segment from each projectile's previous position (recorded by `advanceProjectiles`) to its current position against hull spheres. The ship broadphase query is expanded by the segment length plus the largest hull impact radius, preserving the stable cell-traversal order while preventing fast projectiles from tunneling between ticks.
- Fleets spawn facing the opposing fleet anchor using the simulation convention heading `0` = `+Z` (`Math.atan2(dir.x, dir.z)`, as in `computeHeadingYaw`). Cone-limited sensors therefore acquire the enemy instead of staring perpendicular to it. When a team has no sensor contact, the AI's `Advance` intent seeks `blackboard.lastKnownEnemyPosition` (only refreshed from contacts actually seen on the current tick) or the map centre, so fleets close and reacquire rather than orbiting their own centroid. `resetGame` clears the stored last-known positions.

## Match Lifecycle & Carrier Hangar Reserves

- `GameState.match` (`MatchState` in `src/types/simulation.ts`) tracks `phase` (`active` | `ended`), `winner` (`Team | 'draw' | null`), `endedAtTick`, and `hasCombatants`. `hasCombatants` flips true once a living ship is observed, which distinguishes an all-eliminated draw from a match that has not spawned ships yet.
- `updateMatchStateSystem` (`src/game/systems/match.ts`) runs last in `POST_PHYSICS_PIPELINE` so projectile and explosion resolution have already destroyed dead ships. It counts living ships (`hp > 0`) per team directly from `state.queries.ships.entities` rather than the AI blackboard, whose team counts are only refreshed on AI ticks. When a team reaches zero it records the winner (or `'draw'` when both are empty).
- `MATCH_CONFIG` (`src/config/match.ts`) defaults to `autoRematch: false` with `rematchDelaySeconds: 5`. When auto-rematch is enabled and the delay has elapsed, the system calls `requestReset(state)` (coalesced, so repeated ticks queue a single reset). The queued reset runs at the next post-physics flush, never mid-step.
- `resetGame` restores the match to its default active state and respawns carriers, which re-seeds their hangar reserves.
- In worker-only mode (`?sim_worker_render_only`) the main thread owns a render-only `GameState`, so `GameState.match` never advances there. The worker copies its authoritative `GameState.match` into each snapshot, and the HUD reads it through `useWorkerMatch` so the result line (Alliance/Reavers victory or Draw) matches main-thread mode. The same snapshots drive `useWorkerHudTelemetry` (per-team fleet strength and hull integrity totals) with `useWorkerShipCounts` as a ship-count fallback when per-team telemetry is unavailable. `?sim_worker` / `?sim_worker_render` modes keep the main-thread match as the HUD source.
- Carriers have a finite hangar reserve: `CarrierLaunchConfig.reserve` (12 in `CARRIER_LAUNCH_CONFIG`) seeds `CarrierComponent.remainingReserve` in `spawnShip`. `updateCarrierLaunchSystem` launches at most `min(batchSize, availableSlots, remainingReserve)` fighters, decrements the reserve by the number launched, and stops once it reaches zero even if active fighters die.

## Assets, Decoders & Rendering Subsystems

- **glTF & decoders**: Models are cached via `@react-three/drei`’s `useGLTF`. Draco/Meshopt/KTX2 decoding is configured in `src/renderer/loaders/gltfDecoders.ts`; self-hosted decoder assets are emitted under `dist/decoders/` by `vite.config.ts`, and hull GLTFs are shipped compressed.
- **Instanced effects**: Explosion, thruster glow, and ship impostor layers update mesh bounds while writing live transforms so Three.js can cull offscreen batches. Explosion lights use a pool of eight, ranked by intensity and camera distance. Turret gizmos mount only when their debug flag is enabled.
- **Planet and star textures**: Full-resolution Ice and Gas Giant maps ship as WebP, with existing low-resolution PNG maps for fallback. Regenerate the lossless star organic WebP and RGBA noise PNG with `node scripts/generate_star_disk_textures.mjs` and `cwebp` installed on PATH.
- **Disposal & pooling**: Dispose Three.js resources you create; reuse/pool objects in per-frame hot paths (`src/utils/tempVectors.ts`, `src/game/explosions.ts`).
- **Quality & postprocessing**: Quality presets live in `src/config/quality.ts`. Postprocessing lives in `src/config/postprocessing.ts` (`colorPipeline` + `N8AO`).
- **Bundle splitting & lazy overlays**: `vite.config.ts` splits `rapier`, `react`, `three`, `r3f`, `postprocessing`, `simulation` (`src/game/**`), and `vendors` into dedicated chunks. Non-critical modals, debug overlays, and opt-in layers (`FleetComposerPanel`, `AfterActionReportModal`, `ProgressionPanel`, `PerfMonitorOverlay`, `AiDebugOverlay`, `ExplosionDebugOverlay`, `RingDebugPanel`, `WorkerShipsLayer`, `WorkerCombatVfxLayer`, `TacticalOverlayLayer`) are lazy-loaded behind their active flags. `PerfMonitorOverlay` is a built-in draggable WebGL stats overlay (FPS, frame time, `gl.info` draw calls/triangles/geometries/textures) with no `r3f-perf` dependency.
- **Camera rig**: Pure trauma/shake math lives in `src/renderer/cameraRig/`, consumed by `src/components/CameraRig.tsx`.

## Further Reference

- Detailed `src/` file inventory: `spec/src-structure.md` (note: check against actual files if recently refactored).
