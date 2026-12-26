/**
 * R-36 (OPS-002) — Coherencia evidencia↔status del registro de riesgos.
 *
 * Origen (P2 Codex #1914, comentario 5060978426): el registro mantenía R-36
 * como VERIFIED — y lo contaba entre los riesgos verificados — pese a que su
 * PROPIA evidencia fechada registraba la observación real `protected: false`
 * el 2026-12-25 y el 2026-12-26 (repo privado: el plan no ofrece protección
 * de ramas y la aplicada el 2026-12-12 se perdió). La contradicción estaba
 * presente en main el mismo día.
 *
 * Este módulo codifica la invariante que corrige ese defecto:
 *
 *   MIENTRAS la última señal fechada de la evidencia de R-36 sea la REGRESIÓN
 *   (protected false / error de verificación), el registro NO permite que
 *   R-36 aparezca como VERIFIED — debe permanecer OPEN.
 *
 *   Cuando la última señal fechada sea una RESTAURACIÓN verificada
 *   (protected true observado tras la regresión), VERIFIED vuelve a ser
 *   un estado legítimo.
 *
 * Lo usan la sonda mental del ciclo y, sobre todo, el test adversarial
 * `src/__tests__/quality/r36-register-coherence.test.ts`, que lee el registro
 * REAL del repo: si alguien devuelve R-36 a VERIFIED sin evidencia fechada de
 * restauración, el test falla (rojo). Si el propietario restaura la protección
 * y documenta la observación `protected: true` con fecha posterior, el test
 * sigue verde — la invariante no bloquea recuperaciones legítimas.
 */

/**
 * Extrae la fecha inicial de una entrada de evidencia (formato del registro:
 * "2026-12-26 (texto)..." o "2026-12-26: ...").
 * @param {string} entry
 * @returns {string} fecha ISO "YYYY-MM-DD" o "" si no lleva fecha
 */
export function evidenceDate(entry) {
  if (typeof entry !== "string") return "";
  const m = entry.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : "";
}

/** Patrón de observación de NO protección (regresión). */
const REGRESSION_RE = /protected[ =:]+false/i;
/** Patrón de observación de protección activa (restauración). */
const RESTORED_RE = /protected[ =:]+true/i;

/**
 * Clasifica una entrada de evidencia de R-36.
 * @param {string} entry
 * @returns {"regression"|"restored"|null}
 */
export function classifyEvidence(entry) {
  if (typeof entry !== "string") return null;
  const hasFalse = REGRESSION_RE.test(entry);
  const hasTrue = RESTORED_RE.test(entry);
  // Conservadora: si la entrada menciona ambas observaciones se cuenta como
  // regresión — obliga a documentar la restauración en una entrada propia y
  // fechada (evita ambigüedades dentro de una misma línea de evidencia).
  if (hasFalse) return "regression";
  if (hasTrue) return "restored";
  return null;
}

/**
 * Determina si el registro EXIGE que R-36 esté OPEN según su evidencia.
 * @param {{ id?: string, status?: string, evidence?: string[] }} risk entrada R-36
 * @returns {{ requiresOpen: boolean, reason: string }}
 */
export function r36RequiresOpen(risk) {
  const evidence = Array.isArray(risk?.evidence) ? risk.evidence : [];
  let lastRegression = "";
  let lastRestored = "";
  let anySignal = false;
  for (const entry of evidence) {
    const kind = classifyEvidence(entry);
    if (!kind) continue;
    anySignal = true;
    const date = evidenceDate(entry) || "0000-00-00";
    if (kind === "regression" && date >= lastRegression) lastRegression = date;
    if (kind === "restored" && date >= lastRestored) lastRestored = date;
  }
  if (!anySignal) {
    return { requiresOpen: false, reason: "sin señales fechadas de protection en la evidencia" };
  }
  if (lastRegression && (!lastRestored || lastRestored < lastRegression)) {
    return {
      requiresOpen: true,
      reason: `última señal fechada = REGRESIÓN protected:false (${lastRegression}) sin restauración posterior (última restauración: ${lastRestored || "ninguna"})`,
    };
  }
  return {
    requiresOpen: false,
    reason: `última señal fechada = restauración protected:true (${lastRestored}) ≥ última regresión (${lastRegression || "ninguna"})`,
  };
}

/**
 * Valida la coherencia completa de una entrada R-36 del registro.
 * @param {{ id?: string, status?: string, evidence?: string[] } | undefined | null} risk
 * @returns {{ ok: boolean, problems: string[] }}
 */
export function validateR36Coherence(risk) {
  const problems = [];
  if (!risk) return { ok: false, problems: ["R-36 ausente del registro"] };
  const { requiresOpen, reason } = r36RequiresOpen(risk);
  const status = risk.status ?? "?";
  if (requiresOpen && status === "VERIFIED") {
    problems.push(
      `R-36 es VERIFIED pero su evidencia exige OPEN (${reason}) — el registro NO puede declarar verificada la protección de ramas mientras persista la regresión`
    );
  }
  return { ok: problems.length === 0, problems };
}
