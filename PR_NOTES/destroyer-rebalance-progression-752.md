# Destroyer rebalance + dormant progression cleanup (#752)

**Scope:** design half of #752. Corvette speed, destroyer mounts, per-turret
damage types, carrier reserves, and match flow were already merged and are not
touched here.

## Balance-affecting changes

Destroyer (`src/data/ships/destroyer.ts`):

| Stat                           | Before | After |
| ------------------------------ | ------ | ----- |
| `maxShield`                    | 433    | 300   |
| `shieldRegen`                  | 24.0   | 15.0  |
| Laser battery damage           | 10     | 8     |
| Raw DPS                        | 103.47 | 96.97 |
| Durability (`maxHp + shield`)  | 683    | 550   |
| TTK proxy (`durability / DPS`) | 6.60   | 5.67  |

Duel advantage under the raw proxy: vs Frigate `4.90× → 3.70×`, vs Carrier
`1.86× → 1.40×`. Shield regen is now `72%` of a fighter's raw DPS (was `116%`),
so a fighter can actually pressure the shield. `maxHp`, armor, range, and the
mount layout are unchanged; the destroyer is still the highest-DPS hull.
`test/vitest/ship-balance-destroyer.spec.ts` locks the bounds.

## Progression cleanup

Removed the dormant `Captain.accuracy` trait and the entire morale-ability
surface (`MORALE_ABILITIES`, `MoraleAbility`, `MoraleEffectType`,
`activateMoraleAbility`, `updateCaptainAbilities`, and the morale read in
`repairSubsystems`). Neither had a live consumer: combat has no accuracy model,
and morale abilities had no activation trigger. Captain generation now produces
only `repairSpeed`, which subsystem repair already uses.

This is a breaking type change for anything constructing a `Captain` with
`accuracy` or `moraleAbility`; drop those fields and keep `{ repairSpeed }`.

## Rollback

- Restore the destroyer values from the table above (or revert this PR).
- Restore `Captain`, `MORALE_ABILITIES`, and the removed functions from git if
  the morale design is revived; no runtime state depends on them.
