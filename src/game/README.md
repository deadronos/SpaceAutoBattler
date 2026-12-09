# game/ - Core Game Logic and Systems

The heart of the game engine. Contains game state management, AI systems, physics integration, combat mechanics, and progression systems.

## Core Architecture Files

| File              | Purpose                                                                 |
| ----------------- | ----------------------------------------------------------------------- |
| **state.ts**      | Re-export barrel over `createGameState.ts` and entity lifecycle helpers |
| **config.ts**     | Game configuration parameters and constants                             |
| **subsystems.ts** | Ship subsystem damage/repair helpers                                    |
| **systems.ts**    | Determines system update order (see `systems/pipeline.ts`)              |

## Game Data & Profiles

| File                  | Purpose                                                                  |
| --------------------- | ------------------------------------------------------------------------ |
| **aiProfiles.ts**     | AI behavior profiles defining different difficulty levels and strategies |
| **aiTraits.ts**       | Individual AI ship traits and behavioral characteristics                 |
| **aiDoctrine.ts**     | High-level AI tactical doctrines and strategies                          |
| **aiState.ts**        | Runtime state for individual AI ships                                    |
| **ships.ts**          | Ship definitions and factory functions                                   |
| **turretRegistry.ts** | Registry of turret types and configurations                              |

## Game Logic

| File                    | Purpose                                                                                       |
| ----------------------- | --------------------------------------------------------------------------------------------- |
| **progression.ts**      | Ship progression, leveling, and experience system                                             |
| **metrics.ts**          | Tracking game metrics and statistics                                                          |
| **safeSnapshot.ts**     | Utilities for safely serializing game state                                                   |
| **validation.ts**       | Game state validation and integrity checks                                                    |
| **simulationQueue.ts**  | Queues and schedules AI simulation work                                                       |
| **matchState.ts**       | Default match lifecycle state factory                                                         |
| **SimulationBridge.ts** | Worker bridge: streams transform + match snapshots and exposes match/ship-count subscriptions |

## Subdirectories

### [systems/](./systems/) - Game Systems

Core gameplay systems that execute each frame (combat, physics, AI, projectiles, etc.).

### [physics/](./physics/) - Physics Integration

Wrappers and utilities for Rapier3D physics engine integration with game state.

### [utils/](./utils/) - Utility Functions

Helper functions for game logic (AI calculations, physics utilities).

### [progression/](./progression/) - Progression System

Ship progression, leveling, XP, and talent systems.

### [combat/](./combat/) - Combat Mechanics

Damage calculation and combat-related utilities.

## State Flow

```
GameProvider (top-level)
  ↓ (useState)
GameState
  ├─ Ships (entities)
  ├─ Projectiles (entities)
  ├─ Combat events
  ├─ Match lifecycle (phase / winner / rematch timing)
  └─ Simulation queue

Each frame:
  ├─ systems.ts → determines which systems run
  ├─ physics/index.ts → steps physics
  ├─ systems/combat.ts → resolves damage
  ├─ systems/projectiles.ts → updates projectiles
  ├─ systems/motion.ts → applies movement
  ├─ systems/turrets.ts → fires weapons
  ├─ systems/match.ts → detects match end / optional rematch
  └─ [other systems]
```

## Key Principles

- **Centralized State**: All game state in `GameState` type via React Context
- **Deterministic**: Uses seeded RNG for reproducible gameplay
- **ECS Integration**: Entities managed by Miniplex ECS
- **Physics-Coupled**: Updates are tied to Rapier3D simulation
- **AI-Driven**: Autonomous ship control via AI decision systems
