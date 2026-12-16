import { Vector3 } from 'three';
import { createGameState, disposeGameState } from '../../src/game/state.js';
import { spawnShip } from '../../src/game/ships.js';
import { updateGame } from '../../src/game/systems.js';
import type { DamageType, GameState, ShipEntity, ShipHull, Team } from '../../src/types/index.js';
import { SeededRng } from '../../src/utils/rng.js';
import { collectTestMetrics, runAIScenario } from '../../test/support/aiScenarioHarness.js';

export const SCENARIO_IDS = [
  'fighter-vs-corvette',
  'fighter-squad-vs-corvette',
  'destroyer-vs-corvette-fleet',
  'carrier-vs-mixed-fleet',
  'torpedo-cluster',
  'brawler-oscillation',
] as const;

export type BalanceScenarioId = (typeof SCENARIO_IDS)[number];

export interface DamageByTypeSummary {
  kinetic: number;
  plasma: number;
  ion: number;
  explosive: number;
}

export interface ScenarioReplicateResult {
  seed: number;
  durationSec: number;
  winner: Team | 'draw';
  metrics: Record<string, number | null>;
  damageByType?: DamageByTypeSummary;
}

export interface ScenarioAggregateMetrics {
  [key: string]: number | null;
}

export interface ScenarioReport {
  id: BalanceScenarioId;
  title: string;
  replicates: number;
  blueWinRate: number | null;
  avgDurationSec: number;
  metrics: ScenarioAggregateMetrics;
  damageByTypeAvg?: DamageByTypeSummary;
  runs: ScenarioReplicateResult[];
}

export interface BalanceMatrixReport {
  baseSeed: number;
  seedsPerScenario: number;
  scenarios: ScenarioReport[];
}

export interface RunBalanceMatrixOptions {
  seeds?: number;
  baseSeed?: number;
  scenario?: string;
}

interface ShipSnapshot {
  id: number;
  team: Team;
  hull: ShipHull;
  hp: number;
  shield: number;
}

interface ProjectileSnapshot {
  id: number;
  team: Team;
  damageType: DamageType;
  isTorpedo: boolean;
  damage: number;
}

const DT = 1 / 20;

function deriveSeed(baseSeed: number, scenarioIndex: number, replicateIndex: number): number {
  const rng = new SeededRng(baseSeed + scenarioIndex * 1009 + replicateIndex * 97);
  return rng.int(1, 2_000_000_000);
}

function mean(values: Array<number | null | undefined>): number | null {
  const valid = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (valid.length === 0) return null;
  return valid.reduce((sum, v) => sum + v, 0) / valid.length;
}

function round(value: number | null, digits = 3): number | null {
  if (value === null || !Number.isFinite(value)) return null;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function snapshotShips(state: GameState): Map<number, ShipSnapshot> {
  const map = new Map<number, ShipSnapshot>();
  for (const ship of state.queries.ships.entities as ShipEntity[]) {
    if (ship.ship.hp <= 0) continue;
    map.set(ship.id, {
      id: ship.id,
      team: ship.ship.team,
      hull: ship.ship.hull,
      hp: ship.ship.hp,
      shield: ship.ship.shield,
    });
  }
  return map;
}

function snapshotProjectiles(state: GameState): Map<number, ProjectileSnapshot> {
  const map = new Map<number, ProjectileSnapshot>();
  for (const proj of state.queries.projectiles.entities) {
    const bulletType = proj.projectile.bulletType ?? '';
    const isTorpedo =
      proj.projectile.category === 'torpedo' ||
      bulletType.startsWith('torpedo:') ||
      (proj.projectile.aoeRadius ?? 0) > 0;
    map.set(proj.id, {
      id: proj.id,
      team: proj.projectile.team,
      damageType: proj.projectile.damageType ?? 'kinetic',
      isTorpedo,
      damage: proj.projectile.damage,
    });
  }
  return map;
}

function countAliveByTeam(state: GameState): { blue: number; red: number } {
  let blue = 0;
  let red = 0;
  for (const ship of state.queries.ships.entities as ShipEntity[]) {
    if (ship.ship.hp <= 0) continue;
    if (ship.ship.team === 'blue') blue += 1;
    else red += 1;
  }
  return { blue, red };
}

function attributeDamageType(
  prevProjectiles: Map<number, ProjectileSnapshot>,
  currProjectiles: Map<number, ProjectileSnapshot>,
  attackerTeam: Team,
): DamageType {
  // Prefer a projectile from the attacking team that disappeared on impact this tick.
  for (const [id, proj] of prevProjectiles) {
    if (proj.team === attackerTeam && !currProjectiles.has(id)) {
      return proj.damageType;
    }
  }
  for (const proj of currProjectiles.values()) {
    if (proj.team === attackerTeam) {
      return proj.damageType;
    }
  }
  return 'kinetic';
}

interface CombatObservation {
  durationSec: number;
  winner: Team | 'draw';
  timeToFirstShot: number | null;
  timeToFirstKill: number | null;
  firstBlueDeathTime: number | null;
  firstRedShieldDepletionTime: number | null;
  firstBlueShieldDepletionTime: number | null;
  blueLosses: number;
  redLosses: number;
  damageToRed: number;
  damageToBlue: number;
  hullDamageTotal: number;
  totalDamageDealt: number;
  damageByType: DamageByTypeSummary;
  torpedoHitEvents: number;
  torpedoCasualties: number;
  torpedoMultiKillEvents: number;
}

async function runCombatSimulation(
  seed: number,
  maxTicks: number,
  setup: (state: GameState) => void,
): Promise<CombatObservation> {
  const state = await createGameState();
  try {
    state.rng = new SeededRng(seed);
    setup(state);

    let timeToFirstShot: number | null = null;
    let timeToFirstKill: number | null = null;
    let firstBlueDeathTime: number | null = null;
    let firstRedShieldDepletionTime: number | null = null;
    let firstBlueShieldDepletionTime: number | null = null;
    let blueLosses = 0;
    let redLosses = 0;
    let damageToRed = 0;
    let damageToBlue = 0;
    let hullDamageTotal = 0;
    let totalDamageDealt = 0;
    const damageByType: DamageByTypeSummary = {
      kinetic: 0,
      plasma: 0,
      ion: 0,
      explosive: 0,
    };
    let torpedoHitEvents = 0;
    let torpedoCasualties = 0;
    let torpedoMultiKillEvents = 0;

    let ticksRun = 0;
    for (let tick = 0; tick < maxTicks; tick += 1) {
      const prevShips = snapshotShips(state);
      const prevProjectiles = snapshotProjectiles(state);

      updateGame(state, DT);
      ticksRun = tick + 1;
      const simTime = state.time;

      const currShips = snapshotShips(state);
      const currProjectiles = snapshotProjectiles(state);

      if (timeToFirstShot === null && currProjectiles.size > 0) {
        timeToFirstShot = simTime;
      }

      let blueKillsThisTick = 0;
      let blueDamagedThisTick = false;

      for (const [id, prev] of prevShips) {
        const curr = currShips.get(id);
        const shieldDelta = curr ? Math.max(0, prev.shield - curr.shield) : prev.shield;
        const hpDelta = curr ? Math.max(0, prev.hp - curr.hp) : prev.hp;
        const totalDelta = shieldDelta + hpDelta;

        if (totalDelta > 0) {
          totalDamageDealt += totalDelta;
          hullDamageTotal += hpDelta;
          const attackerTeam: Team = prev.team === 'blue' ? 'red' : 'blue';
          const dtype = attributeDamageType(prevProjectiles, currProjectiles, attackerTeam);
          damageByType[dtype] = (damageByType[dtype] ?? 0) + totalDelta;

          if (prev.team === 'red') {
            damageToRed += totalDelta;
            if (
              prev.shield > 0 &&
              (!curr || curr.shield <= 0) &&
              firstRedShieldDepletionTime === null
            ) {
              firstRedShieldDepletionTime = simTime;
            }
          } else {
            damageToBlue += totalDelta;
            blueDamagedThisTick = true;
            if (
              prev.shield > 0 &&
              (!curr || curr.shield <= 0) &&
              firstBlueShieldDepletionTime === null
            ) {
              firstBlueShieldDepletionTime = simTime;
            }
          }
        }

        if (!curr) {
          if (timeToFirstKill === null) timeToFirstKill = simTime;
          if (prev.team === 'blue') {
            blueLosses += 1;
            blueKillsThisTick += 1;
            if (firstBlueDeathTime === null) firstBlueDeathTime = simTime;
          } else {
            redLosses += 1;
          }
        }
      }

      let redTorpedoExpired = false;
      for (const [id, prevProj] of prevProjectiles) {
        if (prevProj.team === 'red' && prevProj.isTorpedo && !currProjectiles.has(id)) {
          redTorpedoExpired = true;
          break;
        }
      }
      if (redTorpedoExpired && (blueDamagedThisTick || blueKillsThisTick > 0)) {
        torpedoHitEvents += 1;
        torpedoCasualties += blueKillsThisTick;
        if (blueKillsThisTick >= 2) {
          torpedoMultiKillEvents += 1;
        }
      }

      const alive = countAliveByTeam(state);
      if (alive.blue === 0 || alive.red === 0) {
        break;
      }
    }

    const alive = countAliveByTeam(state);
    const winner: Team | 'draw' =
      alive.blue > 0 && alive.red === 0
        ? 'blue'
        : alive.red > 0 && alive.blue === 0
          ? 'red'
          : 'draw';

    return {
      durationSec: ticksRun * DT,
      winner,
      timeToFirstShot,
      timeToFirstKill,
      firstBlueDeathTime,
      firstRedShieldDepletionTime,
      firstBlueShieldDepletionTime,
      blueLosses,
      redLosses,
      damageToRed,
      damageToBlue,
      hullDamageTotal,
      totalDamageDealt,
      damageByType,
      torpedoHitEvents,
      torpedoCasualties,
      torpedoMultiKillEvents,
    };
  } finally {
    disposeGameState(state);
  }
}

async function runFighterVsCorvette(seed: number): Promise<ScenarioReplicateResult> {
  const obs = await runCombatSimulation(seed, 1200, (state) => {
    spawnShip(state, {
      hull: 'fighter',
      team: 'blue',
      position: new Vector3(-180, 0, 0),
      heading: Math.PI / 2,
    });
    spawnShip(state, {
      hull: 'corvette',
      team: 'red',
      position: new Vector3(180, 0, 0),
      heading: -Math.PI / 2,
    });
  });

  return {
    seed,
    durationSec: obs.durationSec,
    winner: obs.winner,
    metrics: {
      timeToFirstShot: obs.timeToFirstShot,
      timeToFirstKill: obs.timeToFirstKill,
      fighterSurvivalTime: obs.firstBlueDeathTime ?? obs.durationSec,
      damageDealtBeforeDeath: obs.damageToRed,
    },
  };
}

async function runFighterSquadVsCorvette(seed: number): Promise<ScenarioReplicateResult> {
  const obs = await runCombatSimulation(seed, 1200, (state) => {
    const offsets = [new Vector3(-200, 0, -35), new Vector3(-220, 0, 0), new Vector3(-200, 0, 35)];
    for (const pos of offsets) {
      spawnShip(state, {
        hull: 'fighter',
        team: 'blue',
        position: pos,
        heading: Math.PI / 2,
      });
    }
    spawnShip(state, {
      hull: 'corvette',
      team: 'red',
      position: new Vector3(200, 0, 0),
      heading: -Math.PI / 2,
    });
  });

  return {
    seed,
    durationSec: obs.durationSec,
    winner: obs.winner,
    metrics: {
      fighterLosses: obs.blueLosses,
      corvetteShieldDepletionTime: obs.firstRedShieldDepletionTime,
    },
  };
}

async function runDestroyerVsCorvetteFleet(seed: number): Promise<ScenarioReplicateResult> {
  const obs = await runCombatSimulation(seed, 1800, (state) => {
    spawnShip(state, {
      hull: 'destroyer',
      team: 'blue',
      position: new Vector3(-300, 0, 0),
      heading: Math.PI / 2,
    });
    const zOffsets = [-120, -40, 40, 120];
    for (const z of zOffsets) {
      spawnShip(state, {
        hull: 'corvette',
        team: 'red',
        position: new Vector3(300, 0, z),
        heading: -Math.PI / 2,
      });
    }
  });

  return {
    seed,
    durationSec: obs.durationSec,
    winner: obs.winner,
    metrics: {
      shieldToHullTransitionTime: obs.firstBlueShieldDepletionTime,
      corvetteLosses: obs.redLosses,
      engagementDuration: obs.durationSec,
    },
  };
}

async function runCarrierVsMixedFleet(seed: number): Promise<ScenarioReplicateResult> {
  const obs = await runCombatSimulation(seed, 1800, (state) => {
    spawnShip(state, {
      hull: 'carrier',
      team: 'blue',
      position: new Vector3(-360, 0, 0),
      heading: Math.PI / 2,
    });
    spawnShip(state, {
      hull: 'frigate',
      team: 'red',
      position: new Vector3(360, 0, 0),
      heading: -Math.PI / 2,
    });
    spawnShip(state, {
      hull: 'corvette',
      team: 'red',
      position: new Vector3(340, 0, -70),
      heading: -Math.PI / 2,
    });
    spawnShip(state, {
      hull: 'corvette',
      team: 'red',
      position: new Vector3(340, 0, 70),
      heading: -Math.PI / 2,
    });
    spawnShip(state, {
      hull: 'fighter',
      team: 'red',
      position: new Vector3(310, 0, -35),
      heading: -Math.PI / 2,
    });
    spawnShip(state, {
      hull: 'fighter',
      team: 'red',
      position: new Vector3(310, 0, 35),
      heading: -Math.PI / 2,
    });
  });

  const shieldPenetrationRate =
    obs.totalDamageDealt > 0 ? obs.hullDamageTotal / obs.totalDamageDealt : 0;

  return {
    seed,
    durationSec: obs.durationSec,
    winner: obs.winner,
    damageByType: obs.damageByType,
    metrics: {
      shieldPenetrationRate,
      totalDamageDealt: obs.totalDamageDealt,
    },
  };
}

async function runTorpedoCluster(seed: number): Promise<ScenarioReplicateResult> {
  const obs = await runCombatSimulation(seed, 1200, (state) => {
    // Tight cluster within 8 units (torpedo aoeRadius is 12).
    const clusterPositions = [
      new Vector3(-240, 0, 0),
      new Vector3(-244, 0, -4),
      new Vector3(-244, 0, 4),
      new Vector3(-236, 0, -4),
      new Vector3(-236, 0, 4),
    ];
    for (const pos of clusterPositions) {
      spawnShip(state, {
        hull: 'fighter',
        team: 'blue',
        position: pos,
        heading: Math.PI / 2,
      });
    }
    spawnShip(state, {
      hull: 'destroyer',
      team: 'red',
      position: new Vector3(260, 0, 0),
      heading: -Math.PI / 2,
    });
  });

  const casualtiesPerTorpedoHit =
    obs.torpedoHitEvents > 0 ? obs.torpedoCasualties / obs.torpedoHitEvents : 0;
  const multiKillRate =
    obs.torpedoHitEvents > 0 ? obs.torpedoMultiKillEvents / obs.torpedoHitEvents : 0;

  return {
    seed,
    durationSec: obs.durationSec,
    winner: obs.winner,
    metrics: {
      torpedoHitEvents: obs.torpedoHitEvents,
      casualtiesPerTorpedoHit,
      multiKillRate,
      fighterLosses: obs.blueLosses,
    },
  };
}

async function runBrawlerOscillationProbe(seed: number): Promise<ScenarioReplicateResult> {
  const ticks = 200;
  const log = runAIScenario({
    name: 'brawler-oscillation',
    ticks,
    seed,
    ships: [
      { id: 1, team: 'blue', hull: 'corvette', position: [-220, 0, -40], profileId: 'brawler' },
      { id: 2, team: 'blue', hull: 'frigate', position: [-240, 0, 40], profileId: 'brawler' },
      { id: 3, team: 'red', hull: 'corvette', position: [220, 0, -40], profileId: 'brawler' },
      { id: 4, team: 'red', hull: 'destroyer', position: [280, 0, 40], profileId: 'artillery' },
    ],
  });

  const testMetrics = collectTestMetrics(log);
  const prevIntent = new Map<number, string>();
  let intentSwitches = 0;
  const probedIds = new Set([1, 2, 3]);

  for (const entry of log.entries) {
    for (const cmd of entry.commands) {
      if (!probedIds.has(cmd.id)) continue;
      const last = prevIntent.get(cmd.id);
      if (last !== undefined && last !== cmd.intent) {
        intentSwitches += 1;
      }
      prevIntent.set(cmd.id, cmd.intent);
    }
  }

  const durationSec = ticks * log.tickInterval;
  const intentSwitchFrequency =
    durationSec > 0 ? intentSwitches / (probedIds.size * durationSec) : 0;

  return {
    seed,
    durationSec,
    winner: 'draw',
    metrics: {
      headingAmplitudeAvg: testMetrics.headingAmplitude.avg,
      verticalDispersion: testMetrics.verticalDispersion.fighterEscortVerticalRatio,
      intentSwitchFrequency,
    },
  };
}

interface ScenarioDefinition {
  id: BalanceScenarioId;
  title: string;
  runner: (seed: number) => Promise<ScenarioReplicateResult>;
}

const SCENARIOS: readonly ScenarioDefinition[] = [
  {
    id: 'fighter-vs-corvette',
    title: 'Fighter 1v1 vs Corvette',
    runner: runFighterVsCorvette,
  },
  {
    id: 'fighter-squad-vs-corvette',
    title: 'Fighter Squad (3v1) vs Corvette',
    runner: runFighterSquadVsCorvette,
  },
  {
    id: 'destroyer-vs-corvette-fleet',
    title: 'Destroyer vs Corvette Fleet (1v4)',
    runner: runDestroyerVsCorvetteFleet,
  },
  {
    id: 'carrier-vs-mixed-fleet',
    title: 'Carrier vs Mixed Fleet',
    runner: runCarrierVsMixedFleet,
  },
  {
    id: 'torpedo-cluster',
    title: 'Torpedo Cluster (5 Fighters vs Destroyer)',
    runner: runTorpedoCluster,
  },
  {
    id: 'brawler-oscillation',
    title: 'Brawler Oscillation Probe',
    runner: runBrawlerOscillationProbe,
  },
];

function aggregateScenario(
  def: ScenarioDefinition,
  runs: ScenarioReplicateResult[],
): ScenarioReport {
  const metricKeys = new Set<string>();
  for (const run of runs) {
    for (const key of Object.keys(run.metrics)) {
      metricKeys.add(key);
    }
  }

  const metrics: ScenarioAggregateMetrics = {};
  for (const key of metricKeys) {
    metrics[key] = round(mean(runs.map((r) => r.metrics[key])));
  }

  const hasWinners = def.id !== 'brawler-oscillation';
  const blueWins = runs.filter((r) => r.winner === 'blue').length;
  const blueWinRate = hasWinners && runs.length > 0 ? round(blueWins / runs.length) : null;
  const avgDurationSec = round(mean(runs.map((r) => r.durationSec))) ?? 0;

  let damageByTypeAvg: DamageByTypeSummary | undefined;
  if (runs.some((r) => r.damageByType)) {
    damageByTypeAvg = {
      kinetic: round(mean(runs.map((r) => r.damageByType?.kinetic))) ?? 0,
      plasma: round(mean(runs.map((r) => r.damageByType?.plasma))) ?? 0,
      ion: round(mean(runs.map((r) => r.damageByType?.ion))) ?? 0,
      explosive: round(mean(runs.map((r) => r.damageByType?.explosive))) ?? 0,
    };
  }

  return {
    id: def.id,
    title: def.title,
    replicates: runs.length,
    blueWinRate,
    avgDurationSec,
    metrics,
    ...(damageByTypeAvg ? { damageByTypeAvg } : {}),
    runs,
  };
}

export async function runBalanceMatrix(
  options: RunBalanceMatrixOptions = {},
): Promise<BalanceMatrixReport> {
  const seedsPerScenario = Math.max(1, Math.floor(options.seeds ?? 10));
  const baseSeed = Math.floor(options.baseSeed ?? 1337);
  const filter = options.scenario?.trim().toLowerCase();

  const selected = filter
    ? SCENARIOS.filter((s) => s.id.toLowerCase() === filter || s.id.toLowerCase().includes(filter))
    : SCENARIOS;

  if (selected.length === 0) {
    throw new Error(
      `Unknown scenario "${options.scenario}". Valid scenarios: ${SCENARIO_IDS.join(', ')}`,
    );
  }

  const scenarios: ScenarioReport[] = [];
  for (const def of selected) {
    const scenarioIndex = SCENARIOS.findIndex((item) => item.id === def.id);
    const runs: ScenarioReplicateResult[] = [];
    for (let rIdx = 0; rIdx < seedsPerScenario; rIdx += 1) {
      const seed = deriveSeed(baseSeed, scenarioIndex, rIdx);
      runs.push(await def.runner(seed));
    }
    scenarios.push(aggregateScenario(def, runs));
  }

  return {
    baseSeed,
    seedsPerScenario,
    scenarios,
  };
}

function formatMetricValue(value: number | null): string {
  if (value === null) return 'n/a';
  return Number.isInteger(value) ? String(value) : value.toFixed(3);
}

export function formatMarkdownReport(report: BalanceMatrixReport): string {
  const lines: string[] = [
    `# Balance Matrix Report (seeds=${report.seedsPerScenario}, baseSeed=${report.baseSeed})`,
    '',
    '| Scenario | Seeds | Blue Win Rate | Avg Duration (s) | Key Metrics |',
    '| --- | ---: | ---: | ---: | --- |',
  ];

  for (const s of report.scenarios) {
    const winRate = s.blueWinRate === null ? 'n/a' : `${(s.blueWinRate * 100).toFixed(1)}%`;
    const metricParts = Object.entries(s.metrics).map(([k, v]) => `${k}=${formatMetricValue(v)}`);
    if (s.damageByTypeAvg) {
      const d = s.damageByTypeAvg;
      metricParts.push(
        `dmgType={K:${d.kinetic.toFixed(1)},P:${d.plasma.toFixed(1)},I:${d.ion.toFixed(1)},E:${d.explosive.toFixed(1)}}`,
      );
    }
    lines.push(
      `| ${s.id} | ${s.replicates} | ${winRate} | ${s.avgDurationSec.toFixed(2)} | ${metricParts.join(', ')} |`,
    );
  }

  return lines.join('\n');
}
