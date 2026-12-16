#!/usr/bin/env node

import process from 'node:process';
import { formatMarkdownReport, runBalanceMatrix, SCENARIO_IDS } from './scenarios.js';

interface CliArgs {
  seeds: number;
  baseSeed: number;
  scenario?: string;
  json: boolean;
  help: boolean;
}

function parseCliArgs(argv: string[]): CliArgs {
  const args: CliArgs = {
    seeds: 10,
    baseSeed: 1337,
    json: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--') continue;
    if (token === '--help' || token === '-h') {
      args.help = true;
    } else if (token === '--json') {
      args.json = true;
    } else if (token === '--seeds') {
      const raw = argv[++i];
      const parsed = Number(raw);
      if (!Number.isInteger(parsed) || parsed < 1) {
        throw new Error(`Invalid --seeds value "${raw}". Expected a positive integer.`);
      }
      args.seeds = parsed;
    } else if (token === '--seed') {
      const raw = argv[++i];
      const parsed = Number(raw);
      if (!Number.isInteger(parsed)) {
        throw new Error(`Invalid --seed value "${raw}". Expected an integer.`);
      }
      args.baseSeed = parsed;
    } else if (token === '--scenario') {
      const raw = argv[++i];
      if (!raw) {
        throw new Error('Missing value for --scenario.');
      }
      args.scenario = raw;
    } else {
      throw new Error(`Unknown argument "${token}". Use --help for usage.`);
    }
  }

  return args;
}

function printUsage(): void {
  console.log(
    [
      'Usage: pnpm run balance:matrix -- [options]',
      '',
      'Options:',
      '  --seeds <n>         Number of seeded replicates per scenario (default: 10)',
      '  --seed <n>          Base RNG seed for deterministic replicate derivation (default: 1337)',
      `  --scenario <name>   Run a single scenario (${SCENARIO_IDS.join(', ')})`,
      '  --json              Output machine-readable JSON instead of Markdown table',
      '  -h, --help          Show this help message',
    ].join('\n'),
  );
}

async function main(): Promise<void> {
  const parsed = parseCliArgs(process.argv.slice(2));
  if (parsed.help) {
    printUsage();
    return;
  }

  const report = await runBalanceMatrix({
    seeds: parsed.seeds,
    baseSeed: parsed.baseSeed,
    scenario: parsed.scenario,
  });

  if (parsed.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(formatMarkdownReport(report));
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`[balance:matrix] ${message}`);
  process.exitCode = 1;
});
