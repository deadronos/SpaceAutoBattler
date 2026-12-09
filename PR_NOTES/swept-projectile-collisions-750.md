# Swept projectile collisions + per-hull scales (#750)

**Status:** gameplay/balance change (hitboxes and projectile impacts).

## What changed

- Projectile impact (and proximity-fuse) checks now test the swept segment from
  the projectile's previous position to its current position instead of only the
  endpoint. `advanceProjectiles` records `projectile.previousPosition` each tick;
  the spawn adapter seeds it so the first tick has a valid segment.
- The ship broadphase query is expanded by the swept distance plus the largest
  hull impact radius (and projectile radius), keeping the existing stable
  cell-traversal order and first-hit break semantics.
- Hull `scale` is no longer uniform: fighter `0.8`, corvette `0.95`,
  frigate `1.15`, destroyer `1.4`, carrier `1.7`. `spawnShip` derives the capsule
  collider from the hull scale (`halfHeight = 0.8 * scale`, `radius = 0.6 * scale`).

## Balance impact

- Fighter/corvette hitboxes shrink; frigate/destroyer/carrier hitboxes grow
  (`impactRadius = scale * 0.9 + projectileRadius`).
- Fast projectiles (e.g. side lasers at speed 250) now reliably hit ships they
  cross between 20 Hz ticks instead of tunneling through.
- Rendering, muzzle offsets, turret offsets and explosion sizing follow
  `transform.scale`, so hulls now read as visibly different size tiers.

No RNG calls or module-level mutable state were added. For a given seed, outcomes
change only through the intended hitbox sizing and tunneling fixes.
