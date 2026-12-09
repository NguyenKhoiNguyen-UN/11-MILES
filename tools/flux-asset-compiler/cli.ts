#!/usr/bin/env node
import path from 'node:path';
import {
  ALL_GRAPHICS_PRESETS,
  type GraphicsQualityPreset,
} from '../../src/rendering/graphicsPresets';
import { DEFAULT_MAX_CHUNK_BYTES } from '../../src/assets/chunkedBinaryVerifier';
import { COMPILER_VERSION, type CompilerOptions } from './compilerTypes';
import {
  executeCompilation,
  getActiveCompilerToolVersions,
  planCompilation,
  scanMasterDirectory,
  verifyCompiledOutput,
} from './compilerCore';

const HELP_TEXT = `
Flux Automatic Asset Compiler v${COMPILER_VERSION} (11 MILES — Web Edition / Flux Studio)
Standalone Windows & Linux CLI — Read-Only Master Processing

USAGE:
  npm run compiler -- <command> [options]
  flux-compiler.cmd <command> [options]            (Windows CMD)
  .\\flux-compiler.ps1 <command> [options]         (Windows PowerShell)

COMMANDS:
  scan      Read-only streaming scan & SHA-256 inventory of --master
  plan      Generate deterministic compilation plan & cache/memory budget check
  build     Compile assets into content-addressed --out payloads & manifest.json
  resume    Resume an interrupted build safely from --cache journal
  verify    Validate manifest schema, payload hashes, and master integrity
  help      Show this help message

OPTIONS:
  --master <dir>       External read-only master assets directory (MUST be separate from --out)
  --out <dir>          Output directory for compiled runtime artifacts & manifest.json
  --cache <dir>        Content-addressed incremental cache directory (default: <out>/.flux-cache)
  --presets <list>     Comma-separated presets (default: very_low,low,medium,high,ultra,ultimate)
  --memory-mb <n>      Conservative memory reservation budget in MiB (default: 512)
  --workers <n>        Maximum concurrent worker count (default: 1)
  --chunk-kb <n>       Bounded streaming binary read block size in KiB (default: 1024)
  --toktx <path>       Optional explicit path to Khronos toktx.exe / toktx CLI
  --dry-run            Plan without writing compiled payloads or manifest
  --json               Print structured JSON report to stdout

INVARIANTS:
  * Master directory is strictly read-only and verified unchanged after build.
  * Ultimate preserves original approved geometry & original texture resolution (zero lossy compression).
  * External assets are emitted as approvalState="review_required" (never auto-approved).
`.trim();

function parseArgs(argv: readonly string[]): {
  command: string;
  flags: Record<string, string | boolean>;
} {
  const KNOWN_COMMANDS = new Set(['scan', 'plan', 'build', 'resume', 'verify', 'help']);
  const args =
    argv.length >= 2 &&
    !KNOWN_COMMANDS.has(argv[0].toLowerCase()) &&
    !argv[0].startsWith('--') &&
    /[\\/]cli\.(ts|js|mjs|cjs)$/i.test(argv[1])
      ? argv.slice(2)
      : [...argv];
  const command = args[0] && !args[0].startsWith('--') ? args[0].toLowerCase() : 'help';
  const flags: Record<string, string | boolean> = {};

  for (let i = command === args[0]?.toLowerCase() ? 1 : 0; i < args.length; i++) {
    const arg = args[i];
    if (!arg.startsWith('--')) continue;
    const key = arg.slice(2);
    const eqIdx = key.indexOf('=');
    if (eqIdx >= 0) {
      flags[key.slice(0, eqIdx)] = key.slice(eqIdx + 1);
    } else if (args[i + 1] && !args[i + 1].startsWith('--')) {
      flags[key] = args[i + 1];
      i += 1;
    } else {
      flags[key] = true;
    }
  }

  return { command, flags };
}

function parsePresets(raw: string | boolean | undefined): GraphicsQualityPreset[] {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    return [...ALL_GRAPHICS_PRESETS];
  }
  const out: GraphicsQualityPreset[] = [];
  for (const part of raw.split(',')) {
    const p = part.trim().toLowerCase() as GraphicsQualityPreset;
    if (!ALL_GRAPHICS_PRESETS.includes(p)) {
      throw new Error(`Invalid preset "${part}". Valid presets: ${ALL_GRAPHICS_PRESETS.join(', ')}`);
    }
    if (!out.includes(p)) out.push(p);
  }
  return out;
}

function buildOptions(flags: Record<string, string | boolean>, resumeFlag: boolean): CompilerOptions {
  const masterDir = typeof flags.master === 'string' ? flags.master : '';
  const outDir = typeof flags.out === 'string' ? flags.out : '';
  if (!masterDir) throw new Error('Missing required option: --master <dir>');
  if (!outDir) throw new Error('Missing required option: --out <dir>');

  const cacheDir =
    typeof flags.cache === 'string'
      ? flags.cache
      : path.join(path.resolve(outDir), '.flux-cache');

  const memoryBudgetMb =
    typeof flags['memory-mb'] === 'string' ? Number(flags['memory-mb']) : 512;
  const maxWorkers =
    typeof flags.workers === 'string' ? Number(flags.workers) : 1;
  const chunkKb =
    typeof flags['chunk-kb'] === 'string' ? Number(flags['chunk-kb']) : DEFAULT_MAX_CHUNK_BYTES / 1024;

  if (!Number.isFinite(memoryBudgetMb) || memoryBudgetMb <= 0) {
    throw new Error(`Invalid --memory-mb value: ${String(flags['memory-mb'])}`);
  }
  if (!Number.isFinite(maxWorkers) || maxWorkers < 1) {
    throw new Error(`Invalid --workers value: ${String(flags.workers)}`);
  }
  if (!Number.isFinite(chunkKb) || chunkKb < 4) {
    throw new Error(`Invalid --chunk-kb value: ${String(flags['chunk-kb'])} (minimum 4 KiB)`);
  }

  return {
    masterDir,
    outDir,
    cacheDir,
    presets: parsePresets(flags.presets),
    memoryBudgetMb,
    maxWorkers: Math.floor(maxWorkers),
    maxChunkBytes: Math.floor(chunkKb * 1024),
    dryRun: Boolean(flags['dry-run']),
    resume: resumeFlag || Boolean(flags.resume),
    toktxPath: typeof flags.toktx === 'string' ? flags.toktx : null,
  };
}

export async function runCli(argv: readonly string[]): Promise<number> {
  const { command, flags } = parseArgs(argv);
  const asJson = Boolean(flags.json);

  try {
    if (command === 'help' || flags.help) {
      console.log(HELP_TEXT);
      if (asJson) {
        console.log(JSON.stringify({ compilerVersion: COMPILER_VERSION, toolVersions: getActiveCompilerToolVersions() }, null, 2));
      }
      return 0;
    }

    if (command === 'scan') {
      const masterDir = typeof flags.master === 'string' ? flags.master : '';
      if (!masterDir) throw new Error('Missing required option: --master <dir>');
      const chunkKb = typeof flags['chunk-kb'] === 'string' ? Number(flags['chunk-kb']) : 1024;
      const report = await scanMasterDirectory(masterDir, { maxChunkBytes: Math.floor(chunkKb * 1024) });
      if (asJson) {
        console.log(JSON.stringify(report, null, 2));
      } else {
        console.log(`Scanned master: ${report.masterDirCanonical}`);
        console.log(`Files: ${report.totalFiles} (${report.models} models, ${report.textures} textures, ${report.audio} audio) | Bytes: ${report.totalBytes}`);
        if (report.rejectedPaths.length > 0) {
          console.log(`Rejected paths: ${report.rejectedPaths.length}`);
        }
      }
      return 0;
    }

    if (command === 'plan') {
      const opts = buildOptions(flags, false);
      const inv = await scanMasterDirectory(opts.masterDir, { maxChunkBytes: opts.maxChunkBytes });
      const plan = await planCompilation(inv, opts);
      if (asJson) {
        console.log(JSON.stringify(plan, null, 2));
      } else {
        console.log(`Plan for ${plan.masterDirCanonical} -> ${plan.outDirCanonical}`);
        console.log(`Tasks: ${plan.tasks.length} | Cached: ${plan.estimatedCacheHits} | Blocked(mem): ${plan.blockedTasks.length}`);
      }
      return plan.blockedTasks.length > 0 ? 2 : 0;
    }

    if (command === 'build' || command === 'resume') {
      const opts = buildOptions(flags, command === 'resume');
      const report = await executeCompilation(opts);
      if (asJson) {
        console.log(JSON.stringify(report, null, 2));
      } else {
        console.log(`Build ${report.ok ? 'SUCCEEDED' : 'FINISHED WITH ISSUES'} (dryRun=${report.dryRun}, resumed=${report.resumed})`);
        console.log(`Tasks: ${report.completedTasks}/${report.totalTasks} | CacheHits: ${report.cacheHits} | UniquePayloads: ${report.uniquePhysicalPayloads} | MasterDiff: ${report.masterChecksumDiffCount}`);
        if (report.manifestPath) console.log(`Manifest: ${report.manifestPath}`);
        for (const w of report.warnings) console.warn(`WARN: ${w}`);
        for (const e of report.errors) console.error(`ERROR: ${e}`);
      }
      return report.ok ? 0 : 1;
    }

    if (command === 'verify') {
      const outDir = typeof flags.out === 'string' ? flags.out : '';
      if (!outDir) throw new Error('Missing required option: --out <dir>');
      const masterDir = typeof flags.master === 'string' ? flags.master : undefined;
      const report = await verifyCompiledOutput(outDir, masterDir);
      if (asJson) {
        console.log(JSON.stringify(report, null, 2));
      } else {
        console.log(`Verify ${report.valid ? 'VALID' : 'INVALID'}: ${report.manifestPath}`);
        console.log(`Payloads checked: ${report.checkedPayloads} | Missing: ${report.missingPayloads} | HashMismatches: ${report.hashMismatches}`);
        for (const issue of report.schemaIssues) console.error(`ISSUE: ${issue}`);
      }
      return report.valid ? 0 : 1;
    }

    console.error(`Unknown command "${command}". Run with "help" for usage.`);
    return 1;
  } catch (err) {
    console.error(`Compiler error: ${err instanceof Error ? err.message : String(err)}`);
    return 1;
  }
}

// Execute only when run directly as CLI script
const isDirectMain =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  path.resolve(process.argv[1]).endsWith(path.join('flux-asset-compiler', 'cli.ts'));

if (isDirectMain) {
  runCli(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
