# AI V2 Overview

_Updated: 2025-09-22_

## Goals

- Provide deterministic, profile-driven ship behaviors with varied intents (attack, kite, escort, intercept, reposition, regroup, flee).
- Share expensive queries via an AI blackboard so 300 ships can be processed within a fixed budget.
- Serve as the only AI decision path: the previous fallback was removed, so there is no legacy on/off switch.

## Architecture

- **AI Manager (`GameState.ai`)** — stores feature flag, tick interval (base 12 Hz; 15 Hz when the tick-rate experiment is on), max ships per tick, accumulator, tick index, slice cursor, escort assignments, and live metrics (per-tick/total decisions, skipped ships, budget hits).
- **Blackboard (`GameState.blackboard`)** — caches ally centroids, team posture, nearest enemy per ship, and VIP threat mapping. Rebuilt each AI tick.
- **Profiles (`src/game/aiProfiles.ts`)** — describe desired engagement bands, aggression/patience knobs, class biases, and gates. Ships pick defaults on spawn via hull → profile mapping.
- **Traits (`src/game/aiTraits.ts`)** — deterministic per-ship modifiers (±10%) seeded at spawn to vary aggression, patience, and dodge behavior without breaking determinism.
- **Decision System (`updateDecisionSystem`)** — round-robin scheduler evaluating intent utility scores; writes `AICommand` (heading, thrust, strafe, orbit, fire gating, targetId) into each ship’s `ai` component. Tie-breaking uses hashed `traitSeed` + tick index for determinism. Phase 8 extended the scorer/executor set with intercept, reposition, and regroup flows (lead pursuit, orbit spacing, posture-aware retreats). Steering now consumes `profile.orbit` as a tangential blend on Attack/Kite headings, turns `profile.dodgeFreq` + `cooldowns.dodgeAt` into decaying lateral strafe bursts, adds capped local ship-to-ship separation, and lets escorts fire at nearby threats that are inside both weapon range and the forward firing arc.
- **Execution (`prepareShips`)** — interprets `AICommand` each frame (orient, move, fire). Embedded turrets reuse the same target data.

## Feature Flag

- AI v2 is always on. `AI_CONFIG.v2Enabled` defaults to `true` (`src/game/config/aiConfig.ts`), and `AI_V2_DEFAULT=false` is **ignored** — the loader logs `AI v2 fallback has been removed; ignoring AI_V2_DEFAULT=false and forcing v2 on.` and proceeds with v2.
- The UI store (`src/app/uiStore.ts`) likewise forces `aiV2Enabled` to `true`; an attempt to disable it warns and stays enabled.
- The HUD exposes an "AI Debug" toggle so QA can inspect the system without rebuilding; there is no working "AI v2 off" control.
- The AI blackboard still resets each AI tick; decisions always run through the v2 scorer/executor.

## Debug Overlay

- The `AiDebugOverlay` component (`src/components/AiDebugOverlay.tsx`, rendered by `Hud.tsx`) surfaces per-tick metrics (decisions, skipped ships, slice size, budget hits) and the top intent rows (intent, score, band error, LOD, target).
- Overlay refreshes at ~4 Hz and stays opt-in via UI store flag to avoid production perf impact.
- Team postures are displayed alongside budget warnings to speed up tuning.

## Validation

- **Determinism:** `test/vitest/ai-determinism.spec.ts` builds two seeded states and compares command histories over 40 ticks.
- **Utility scoring:** `test/vitest/ai-scorer.spec.ts` snapshots attack/kite/escort/flee plus intercept/reposition/regroup scores across posture, HP, VIP threat, and distance cases.
- **Executors:** `test/vitest/ai-executor.spec.ts` verifies band keeping, escort radius adherence, fire gating, intercept lead aiming, reposition spacing, and regroup thrust scaling.
- **Steering features:** `test/vitest/ai-steering.spec.ts` covers the tangential orbit blend, deterministic dodge cooldown/decay, local ship separation (including lone-ship no-op and co-located tie-break), and escort fire gating by range/arc/team.
- **Executor regression:** `test/vitest/ai-regression.spec.ts` drives `prepareShips`/`executeAICommand` directly (via `test/support/aiTestHooks.ts`) to guard steering and fire-gating behavior; there is no legacy flag-off code path left to compare against.
- **Scenario harness:** `test/vitest/ai-intercept.spec.ts` covers intent selection for intercept/regroup/escort precedence, while `test/vitest/ai-scenario-harness.spec.ts` now replays escort defense, heavy bomber intercept, and artillery retreat fixtures generated via `runAIScenario`.
- **Perf guard:** `pnpm run perf:ai-budget` launches `scripts/perf/assert-ai-budget.ts`, spawning 300 fighters and failing if the average AI tick exceeds the configurable budget. CI can run `pnpm run test:ci` to execute Vitest + perf budget together.

## Follow-ups

- Evaluate higher tick rates once perf headroom is confirmed by the budget script.
- Expand documentation with scenario tuning guides (escort posture tuning, artillery offsets) and continue curating scenario fixtures as new behaviors land.
- Monitor overlay feedback and consider exposing aggregated metrics (per-minute averages) if requested by designers.

## Debug Metrics

- `state.ai.metrics.lastDecisions` — number of ships evaluated during the most recent AI tick.
- `state.ai.metrics.lastSkipped` — ships skipped because they were outside their cadence window or lacked AI data.
- `state.ai.metrics.lastSliceSize` / `lastTotalShips` — slice size processed vs. total ships available.
- `state.ai.metrics.totalDecisions` / `totalSkipped` — lifetime counters useful for soak testing or replay analysis.
- `state.ai.metrics.budgetHits` — increments whenever the tick slice is smaller than the total ship count, flagging potential budget pressure.

Metrics reset counters only on state recreation; consumers should snapshot deltas if they need per-interval aggregates.
