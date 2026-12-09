#!/usr/bin/env node
/**
 * pilot010-build-push-payloads.mjs — Genera los payloads JSON listos para
 * las llamadas push_files de GitHub MCP, replicando los commits locales
 * A-validada + B (sin credenciales git en el sandbox).
 *
 * Uso: node scripts/e2e/pilot010-build-push-payloads.mjs
 * Salida: /home/z/my-project/download/pilot010-push-AB/batch-N.json + MANIFEST.md
 */
import { execSync } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';

const REPO_DIR = '/home/z/my-project/Costpro';
const OUT = '/home/z/my-project/download/pilot010-push-AB';
mkdirSync(OUT, { recursive: true });

const OWNER = 'Nardian90', REPO = 'Costpro';
const BRANCH = 'feat/pilot010-receptions-fc-templates-preferences-20261208';
const BASE = '914b63798'; // HEAD remoto actual

const git = (args) => execSync(`git ${args}`, { cwd: REPO_DIR, encoding: 'utf8', maxBuffer: 1024 * 1024 * 64 });

const commits = [
  { sha: 'c608a5192', msg: 'test(pilot010): batería E2E de certificación línea A (matriz A1-A5) + aplicador gobernado de migraciones a CostproE2E' },
  { sha: 'd8e815037', msg: 'docs(pilot010): checkpoint A-validada — evidencia E2E 38/38 (A1-A5) + worklog de certificación de línea A' },
  { sha: '421381e66', msg: 'feat(pilot010): línea B — puerta /api/cost-sheet-templates (10 ops) + CostAnalyticsView por /api/analytics-views' },
  { sha: 'dc0c75f07', msg: 'chore(pilot010): registrar batería B en writers.manifest + evidencia E2E regenerada 38/38 (checkpoint B)' },
];

const batches = [];
for (const c of commits) {
  const parent = git(`rev-parse ${c.sha}^`).trim();
  const filesRaw = git(`diff --name-status ${parent} ${c.sha}`);
  const entries = filesRaw.split('\n').filter(Boolean).map(line => {
    const parts = line.split('\t');
    const status = parts[0];
    const path = parts[parts.length - 1];
    return { status, path };
  });
  const files = [];
  const verification = [];
  for (const e of entries) {
    if (e.status.startsWith('D')) continue; // sin borrados en este diff
    const content = git(`show ${c.sha}:${e.path}`);
    const sha256 = createHash('sha256').update(content).digest('hex');
    files.push({ path: e.path, content });
    verification.push({ path: e.path, sha256, bytes: Buffer.byteLength(content) });
  }
  batches.push({ commit: c, files, verification });
  console.log(`${c.sha.slice(0, 8)}: ${files.length} archivos (${(files.reduce((a, f) => a + Buffer.byteLength(f.content), 0) / 1024).toFixed(1)} KB)`);
}

// Payloads
let manifest = `# PILOT-010 · Push A-validada + B — payloads push_files\n\n**Tarea:** empujar 4 commits locales (${BASE}..${commits[commits.length - 1].sha.slice(0, 8)}) a \`${BRANCH}\` vía GitHub MCP push_files (sin credenciales git en sandbox).\n\n| Lote | Commit | Archivos |\n|---|---|---|\n`;
batches.forEach((b, i) => {
  const payload = { owner: OWNER, repo: REPO, branch: BRANCH, message: `${b.commit.msg}\n\n(${b.commit.sha})`, files: b.files.map(f => ({ path: f.path, content: f.content })) };
  writeFileSync(`${OUT}/batch-${i + 1}.json`, JSON.stringify(payload));
  manifest += `| batch-${i + 1}.json | ${b.commit.sha.slice(0, 8)} | ${b.files.length} |\n`;
  writeFileSync(`${OUT}/verify-batch-${i + 1}.json`, JSON.stringify(b.verification, null, 1));
});
writeFileSync(`${OUT}/MANIFEST.md`, manifest);
console.log(`\nPayloads escritos en ${OUT}`);
