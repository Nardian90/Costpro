#!/usr/bin/env node
/**
 * CP-REPLAY-SECURITY-HARDENING-001 — GATE DE AUDITORÍA DE DEPENDENCIAS.
 * ============================================================================
 * Sustituye al paso de CI que ocultaba fallos (`bun audit … || echo` +
 * `continue-on-error: true`). Este gate es UN CONTROL REAL:
 *
 *   · EXIT 1 (BLOQUEA) si hay vulnerabilidades severity `critical` o `high`
 *     en el árbol resuelto (bun.lock).
 *   · `moderate`/`low` NO bloquean: se imprimen con evidencia (paquete,
 *     versiones afectadas, advisory, título) para visibilidad y seguimiento.
 *   · NO usa `--ignore` ni suprime advisories: el verde no se consigue
 *     ocultando nada; los residuales moderados quedan identificados en el
 *     expediente CP-REPLAY-SECURITY-HARDENING-001 con versión afectada y
 *     riesgo concreto.
 *
 * Política (misión CP-REPLAY-SECURITY-HARDENING-001, aprobada por el
 * propietario): critical/high BLOQUEAN el build; moderate/low visibles.
 *
 * Uso: node scripts/ci/audit-gate.mjs   (requiere bun en PATH)
 */
import { spawnSync } from 'node:child_process';
import process from 'node:process';

const BIN = process.env.BUN_BIN || 'bun';

const res = spawnSync(BIN, ['audit', '--json'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const raw = res.stdout || '';
const start = raw.indexOf('{');
if (start === -1) {
  // bun audit sin hallazgos imprime cabecera sin JSON; sin JSON = sin advisories
  if (res.status === 0) {
    console.log('[audit-gate] bun audit: SIN vulnerabilidades en el árbol resuelto.');
    process.exit(0);
  }
  console.error('[audit-gate] FATAL: no se pudo ejecutar/parsear `bun audit --json` (exit ' + res.status + ').', res.stderr?.slice(0, 300) || '');
  process.exit(2);
}

let advisories;
try {
  advisories = JSON.parse(raw.slice(start));
} catch (e) {
  console.error('[audit-gate] FATAL: JSON de bun audit no parseable:', String(e).slice(0, 200));
  process.exit(2);
}

const SEVERITY_RANK = { low: 0, moderate: 1, high: 2, critical: 3 };
const THRESHOLD_BLOCK = process.env.AUDIT_GATE_BLOCK_LEVEL || 'high'; // high|critical bloquean

const rows = [];
for (const [pkg, advs] of Object.entries(advisories)) {
  for (const a of advs) {
    const sev = String(a.severity || 'unknown').toLowerCase();
    rows.push({ pkg, sev, url: a.url, title: a.title, vulnerable: a.vulnerable_versions });
  }
}

const count = { critical: 0, high: 0, moderate: 0, low: 0 };
for (const r of rows) if (r.sev in count) count[r.sev]++;

const thresholdRank = SEVERITY_RANK[THRESHOLD_BLOCK] ?? SEVERITY_RANK.high;
const bloqueantes = rows.filter((r) => (SEVERITY_RANK[r.sev] ?? 0) >= thresholdRank);
const visibles = rows.filter((r) => (SEVERITY_RANK[r.sev] ?? 0) < thresholdRank);

console.log(`[audit-gate] árbol resuelto: ${rows.length} advisory-entradas (critical=${count.critical}, high=${count.high}, moderate=${count.moderate}, low=${count.low}). Política: BLOQUEA >= ${THRESHOLD_BLOCK}.`);

if (visibles.length > 0) {
  console.log('[audit-gate] — Residuales NO bloqueantes (visibles para seguimiento):');
  const seen = new Set();
  for (const r of visibles) {
    const key = `${r.pkg}|${r.url}|${r.vulnerable}`;
    if (seen.has(key)) continue;
    seen.add(key);
    console.log(`   · ${r.sev.toUpperCase()} ${r.pkg} (${r.vulnerable}) — ${r.title} — ${r.url}`);
  }
}

if (bloqueantes.length > 0) {
  console.error(`[audit-gate] FALLO: ${bloqueantes.length} vulnerabilidad(es) de severidad >= ${THRESHOLD_BLOCK} en el árbol. Actualiza las dependencias afectadas antes de fusionar:`);
  const seen = new Set();
  for (const r of bloqueantes) {
    const key = `${r.pkg}|${r.url}|${r.vulnerable}`;
    if (seen.has(key)) continue;
    seen.add(key);
    console.error(`   · ${r.sev.toUpperCase()} ${r.pkg} (${r.vulnerable}) — ${r.title} — ${r.url}`);
  }
  process.exit(1);
}

console.log('[audit-gate] OK — sin vulnerabilidades critical/high. Gate de seguridad respetado (sin supresiones).');
process.exit(0);
