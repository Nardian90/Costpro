/**
 * R-36 (OPS-002) — Coherencia evidencia↔status del registro (P2 Codex #1914).
 *
 * Defecto reproducido (comentario Codex 5060978426): el registro v2.44
 * mantenía R-36 como VERIFIED y lo contaba entre los 25 verificados mientras
 * su PROPIA evidencia fechada registraba `protected: false` el 2026-12-25 y
 * el 2026-12-26 (repo privado: el plan no ofrece protección de ramas y la
 * aplicada el 2026-12-12 se perdió). La sonda remota antigua, además, solo
 * contaba HTTP 404 como ABIERTO — el 403 real del endpoint de protección en
 * repo privado daba un falso verde.
 *
 * Invariante codificada (scripts/quality/lib/r36-register-coherence.mjs):
 * mientras la última señal fechada de la evidencia de R-36 sea la REGRESIÓN,
 * el registro NO permite que R-36 aparezca como VERIFIED.
 *
 * El test NO bloquea una recuperación legítima: cuando se documente una
 * observación fechada `protected: true` POSTERIOR a la regresión, VERIFIED
 * vuelve a ser un estado coherente (caso T4).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  evidenceDate,
  classifyEvidence,
  r36RequiresOpen,
  validateR36Coherence,
} from '../../../scripts/quality/lib/r36-register-coherence.mjs';

const REPO = process.cwd();
const REG_JSON = join(REPO, 'docs/quality/business-rules/risk-register.json');
const REG_MD = join(REPO, 'docs/quality/business-rules/RISK-REGISTER.md');

function loadRealRegister() {
  return JSON.parse(readFileSync(REG_JSON, 'utf8'));
}

describe('R-36 — coherencia evidencia↔status del registro (P2 Codex #1914)', () => {
  it('T1. registro REAL: el estado de R-36 coincide con la última señal fechada de su evidencia', () => {
    const reg = loadRealRegister();
    const r36 = reg.risks.find((r: { id: string }) => r.id === 'R-36');
    expect(r36).toBeDefined();
    // Invariante sobre el registro REAL: nunca más la contradicción
    // evidencia↔status del v2.44 (P2 Codex #1914) — si la última señal
    // fechada fuese la regresión, VERIFIED habría de rechazarse aquí.
    const { ok, problems } = validateR36Coherence(r36);
    expect(problems).toEqual([]);
    expect(ok).toBe(true);
    // Estado real documentado (2026-12-27, ADNEGOCIO-CI-R38-CLOSEOUT-001):
    // restauración de la protección fechada y verificada por lectura posterior
    // de API (protected:true, 2026-12-27) POSTERIOR a la regresión del 12-26 →
    // la invariante NO exige OPEN y VERIFIED es coherente. Si esta línea falle
    // en el futuro, es que la evidencia volvió a contradecir el estado.
    const { requiresOpen, reason } = r36RequiresOpen(r36);
    expect(requiresOpen).toBe(false);
    expect(r36.status).toBe('VERIFIED');
    expect(reason).toContain('restauración');
  });

  it('T2. registro REAL (condicional a OPEN): la fila viviría en ABIERTOS — ALTO del MD y los contadores no lo contarían como verificado', () => {
    const reg = loadRealRegister();
    const md = readFileSync(REG_MD, 'utf8');
    const r36 = reg.risks.find((r: { id: string }) => r.id === 'R-36');

    // Coherencia de estado MD↔JSON: si el JSON dice OPEN, el MD no puede
    // seguir declarando la fila dentro de VERIFICADOS — HISTÓRICO.
    const abiertoIdx = md.indexOf('## ABIERTOS — ALTO');
    const verificadosIdx = md.indexOf('## VERIFICADOS — HISTÓRICO');
    const seccionAbiertos = md.slice(abiertoIdx, verificadosIdx);
    const seccionVerificados = md.slice(verificadosIdx);
    if (r36.status === 'OPEN') {
      expect(seccionAbiertos).toMatch(/\|\s*R-36\s*\|/);
      expect(seccionVerificados).not.toMatch(/\|\s*R-36\s*\|/);
      // Los contadores del ESTADO VIVO no cuentan R-36 entre los verificados.
      const verificados = reg.risks.filter((r: { status: string }) => r.status === 'VERIFIED');
      expect(verificados.map((r: { id: string }) => r.id)).not.toContain('R-36');
      const abiertos = reg.risks.filter((r: { status: string }) => r.status === 'OPEN');
      expect(abiertos.map((r: { id: string }) => r.id)).toContain('R-36');
    }
  });

  it('T3. ADVERSARIAL (defecto original): R-36 VERIFIED + regresión vigente → la invariante lo detecta y lo rechaza', () => {
    // Réplica mínima del estado v2.44 (pre-fix): la evidencia fechada dice
    // protected:false pero el status dice VERIFIED. La invariante debe
    // marcarlo — este caso es exactamente el P2 que motivó el fix.
    const v244 = {
      id: 'R-36',
      status: 'VERIFIED',
      evidence: [
        '2026-12-12 (mision ADNEGOCIO-R36-MAIN-PROTECTION-001): branch protection aplicada por API, PUT HTTP 200',
        '2026-12-12: GET /branches/main = protected:true; sonda verde',
        '2026-12-26 (re-verificación): private: true y GET branches/main → protected: false — la regresión PERSISTE',
      ],
    };
    const { requiresOpen } = r36RequiresOpen(v244);
    expect(requiresOpen).toBe(true);
    const { ok, problems } = validateR36Coherence(v244);
    expect(ok).toBe(false);
    expect(problems[0]).toContain('NO puede declarar verificada la protección');
  });

  it('T4. recuperación legítima NO bloqueada: restauración fechada posterior a la regresión → VERIFIED vuelve a ser coherente', () => {
    const restaurado = {
      id: 'R-36',
      status: 'VERIFIED',
      evidence: [
        '2026-12-26 (re-verificación): GET branches/main → protected: false — la regresión PERSISTE',
        '2027-01-10: el propietario restaura la protección (repo público o plan con protección); GET /branches/main → protected:true; PUT /branches/main/protection HTTP 200',
      ],
    };
    const { requiresOpen } = r36RequiresOpen(restaurado);
    expect(requiresOpen).toBe(false);
    const { ok } = validateR36Coherence(restaurado);
    expect(ok).toBe(true);
  });

  it('T5. ADVERSARIAL (orden de señales): la restauración ANTERIOR a la regresión NO cuenta como recuperación', () => {
    const regressionAfterRestore = {
      id: 'R-36',
      status: 'VERIFIED',
      evidence: [
        '2026-12-12: GET /branches/main = protected:true; sonda verde',
        '2026-12-26: re-verificación → protected: false (regresión)',
        '2026-12-13: protected:true observado de nuevo (fecha ANTERIOR a la regresión del 12-26)',
      ],
    };
    const { requiresOpen, reason } = r36RequiresOpen(regressionAfterRestore);
    expect(requiresOpen).toBe(true);
    expect(reason).toContain('REGRESIÓN');
  });

  it('T6. unitarias del módulo: fechas y clasificación de evidencia', () => {
    expect(evidenceDate('2026-12-26 (re-verificación): protected: false')).toBe('2026-12-26');
    expect(evidenceDate('sin fecha explícita')).toBe('');
    expect(classifyEvidence('GET branches/main → protected:false')).toBe('regression');
    expect(classifyEvidence('protected:false (403 de plan)')).toBe('regression');
    expect(classifyEvidence('protected = false')).toBe('regression');
    expect(classifyEvidence('GET /branches/main → protected:true')).toBe('restored');
    expect(classifyEvidence('protected:true aplicada por API')).toBe('restored');
    expect(classifyEvidence('sin observación de protección')).toBeNull();
    // Conservadora: mención de ambas → cuenta como regresión (obliga a
    // documentar la restauración en una entrada propia y fechada).
    expect(classifyEvidence('antes protected:true, hoy protected:false')).toBe('regression');
    // Sin señales → sin exigencia (la invariante no inventa señales).
    expect(r36RequiresOpen({ id: 'R-36', evidence: [] }).requiresOpen).toBe(false);
    expect(validateR36Coherence(undefined).ok).toBe(false);
  });
});
