# Carrier hangar reserves + match-end flow (#752)

**Scope:** game-loop half of #752. Destroyer stats, progression fields, and
other balance items are intentionally untouched (follow-up PR).

## Balance-affecting changes

- Carriers now have a finite hangar reserve (`CARRIER_LAUNCH_CONFIG.reserve`,
  18 fighters). Previously a carrier could replace destroyed fighters forever;
  now it stops launching once the reserve is spent. `maxActive` still caps
  simultaneous fighters, and the reserve only limits lifetime sorties.
- Default match config keeps `autoRematch: false`, so behaviour is unchanged
  unless a caller opts in.

## Rollback

- Set `CARRIER_LAUNCH_CONFIG.reserve` to a large value to approximate the old
  infinite-launch behaviour, or revert this PR.
- Disable auto-rematch with `MATCH_CONFIG.autoRematch = false` (the default).
