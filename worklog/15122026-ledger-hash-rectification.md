# Worklog — 2026-12-15 · ADNEGOCIO-LEDGER-HASH-RECONCILIATION-001

**Misión:** mecanismo general, auditable y append-only para rectificar hashes históricos de `production_migration_ledger` sin alterar los registros originales + dictamen forense de la fila 104 + detección de discrepancias por `ledger-sync-check`. **Producción: CERO escrituras** (solo READ-ONLY por Management API).
**Rama:** `feat/ledger-hash-rectification-20261215` (worktree `/home/z/my-project/wt-ledger` desde `main` `026a7c921` = merge PR #1844, verificado por API).
**Reglas:** no tocar la fila 104 ni los 7 FICHERO_DESCONOCIDO; no reutilizar `reconstructed_historical`/`rolled_back` para otro propósito; no aplicar nada a producción; fail-closed en todo el camino.

## Fase 0 — Preflight

- `origin/main` = `026a7c92137da68e819c5a4f424bdf30ae67ade7` (la referencia histórica del encargo SIGUE vigente; PR #1844 fusionado, merge commit = main). Worktree propio; el checkout `fix/arch-r36-branch-protection` quedó intocado.
- Lecturas obligatorias completas: Runbook §11g + registro de ejecución, `PROCESO_CAMBIOS_PRODUCCION.md`, `ledger-sync-check.mjs` (no comparaba sha256 en ningún camino), migraciones del ledger (20261106130000 creación + 20261130120000 s11g registration + F4 como patrón de ventana controlada), incidencia LEDGER-FILA-104-INCIDENCIA.md, expediente F5 (§11.1 nota 1), expediente R-21, worklogs F5/R-21.
- **Investigación de mecanismo oficial (§4):** NO existe mecanismo documentado para rectificar el hash de una fila `applied` (el trigger solo documenta `rolled_back`; el patrón `reconstructed_historical` es de reconstrucciones) → se diseña mecanismo aditivo propio.
- **7 FICHERO_DESCONOCIDO identificados** (2 `applied` log-unification `20261121130000`/`130100` + 5 `reconstructed_historical` CP-MASTER-001-G*/G-INIT/G-QA/G2-M13/G2-PP) — clasificación conservada byte a byte.

## Fase 1 — Dictamen forense fila 104 (READ-ONLY)

- Fila 104: única de su versión; sha almacenado `efe2a3c671864207b41bfedea5de669965aa8498cf2734597b1db314f18d5c56b`; resto de campos correctos. RPC `update_vale_salida_pending` viva (1 overload; ACL anon=f/auth=t) — verificada en vivo.
- Archivo canónico: sha `efe2a3c671864207cb84721888e8d5b8bea51b5742dcf6039a4fd56ae3add686` (8.945 bytes), **blob `faedfd7026c…` con UN solo commit en toda su historia (`355a2b3acf`, 2026-12-01, +162/−0)** — jamás cambió tras su creación.
- **Dictamen: ERROR DE TRANSCRIPCIÓN** del INSERT manual inicial (prefijo 16 hex correcto, cola desviada; evidencia A1 solo `--check` porque el aplicador con sha programático nació después). **Límite de lo demostrable:** el hash realmente aplicado no es demostrable criptográficamente desde el ledger (el registro quedó viciado por el propio error); se establece por convergencia documental (= hash del blob actual, que es lo que el canal §11g aplicó).
- **Hallazgo adicional:** la simulación del control propuesto reveló **4 discrepancias más invisibles** — filas 22 y 25 (transcripción de 1 carácter, lote m017), fila 73 (hash almacenado == versión intermedia del archivo en `e961cf9b9`; el archivo evolucionó tras aplicarse), fila 100 (variante productiva documentada en el propio `notes`: cuerpo `/36` aplicado ≠ stream `/37`). **Solo 22/25/104 son rectificables honestamente; 73/100 NO** (rectificarlas falsificaría la historia aplicada) — documentado como límite del contrato del mecanismo.

## Fase 2 — Diseño e implementación

- **Migración `20261215120000_ledger_hash_rectification_registry.sql`** (forward-only, idempotente, 0 filas de datos): tablas de autorizaciones (fase AUTORIZADA: frase literal del propietario acotada a fila+versión+hash original exactos) y de rectificaciones (fase APLICADA: FK a la fila original, copia del hash erróneo como evidencia, hash corregido, `supersedes` lineal). Invariantes por BD: 2 triggers append-only 55006, trigger de validación (autorización viva + alcance exacto + versión/archivo == fila original + stored == valor real), trigger de validación de autorizaciones (fail-closed temprano), índices únicos (raíz única por fila / cadena lineal / autorización de un solo uso), CHECKs de formato hex64 y corrected≠stored, RLS deny-all, verificación fail-closed final.
- **`ledger-sync-check`** reescrito con lógica pura extraída a `scripts/ops/ledger-sync-check-logic.mjs`: nuevo CONTROL DE HASHES con 5 estados (MATCH/MATCH_RECONCILED/HASH_MISMATCH/FILE_UNKNOWN/RECONCILIATION_INVALID), resolución canónica (ruta exacta → versión → basename), sha256 de bytes crudos, validación del contrato completo de rectificaciones (cadena íntegra + autorización + stored real + corrected == canónico), degradación declarada si las tablas no existen aún en producción (HASH_MISMATCH — fail-closed; otro error de consulta = exit 4). FICHERO_DESCONOCIDO y sondas de efectos intactos.
- Ciclo de vida documentado en el expediente: original (ledger intacto) → propuesta (este PR, 0 filas) → autorizada (tabla de autorizaciones, §11g futuro) → aplicada y verificada (rectificación + `MATCH_RECONCILED`).

## Fase 3 — Pruebas

- **Batería BD aislada** `scripts/e2e/ledger-rectification-battery.mjs` (CostproE2E, centinela `e2e_is_isolated_db()` dentro de la transacción): 15/15 — T2, T3, T4b (CHECK corrected≠stored), T4c (autorización errónea ×3), T5, T6, T6b, T7, T8/T9/T13 (UPDATE/DELETE bloqueados 55006), T10, T11 (sustitución encadenada), T14 (reuso de autorización 23505), T15 (fila original byte a byte). RESTORE net delta 0 en llamada independiente. 3 iteraciones de corrección durante el desarrollo (fixture DO-block, join de catálogo, aislamiento T4b con autorización válida).
- **Concurrencia real (fase B):** 2 llamadas paralelas compiten por la misma raíz → exactamente 1 gana, la perdedora aborta íntegramente (ni su autorización queda — cero escrituras parciales); esquema desechable DROP limpio.
- **vitest 29/29** (estados del comprobador + contrato estático de la migración). Suite completa en verde (evidencia del CI del PR).
- **Replay canónico:** manifiesto regenerado (267/267, `--check` MATCH) y migración aplicada REALMENTE a la aislada por `reset-remote-e2e-db.mjs --apply-replay`.
- **Fidelidad FULL 7/7** (684 idénticas + 8 declaradas: 5 helpers e2e_* + las 3 funciones trigger del mecanismo, solo-E2E hasta §11g — declaradas en `verify-e2e-fidelity.mjs`).
- **Suite E2E smoke (filtro CI): 140/140** — primera corrida 88 pasados + 3 fallos SOLO por binario de Chromium ausente en el sandbox (`chromium_headless_shell-1255`); instalado y re-ejecutado: 52/52. Higiene: residuos preexistentes (2 tiendas, 4 usuarios) barridos con el mecanismo canónico → **PASS net delta = 0**.

## Fase 4 — Gates

- `tsc --noEmit` PASS (exit 0) · ESLint 0 errores · `check-writers` OK (batería → isolationProtected; comprobador re-documentado; `_updated` acumulativo) · `risk-scan --strict`: 17/17 checks ok, exit 1 por 6 riesgos OPEN **preexistentes idénticos a main** (R-23/R-30/R-32/R-34/R-35/R-36 — demostrado ejecutando el escáner sobre main limpio en worktree temporal; cero hallazgos nuevos) · replay `--check` MATCH · secret-scan del diff: 0.
- Comprobador ANTES/DESPUÉS contra producción (read-only): antes las 5 discrepancias invisibles (FALLO 7 bloqueantes); después **93 MATCH · 5 HASH_MISMATCH · 0 RECONCILIATION_INVALID** + 7 FICHERO_DESCONOCIDO intactos → FALLO 12 bloqueantes (fail-closed correcto: las discrepancias reales ahora son visibles).

## Fase 5 — Documentación

- Expediente `docs/audits/ADNEGOCIO-LEDGER-HASH-RECONCILIATION-001/README.md` (dictamen forense + clasificación de las 5 discrepancias + diseño + batería + gates + procedimiento §11g futuro §8).
- LEDGER-FILA-104-INCIDENCIA.md: nota posterior §7 (mecanismo existe; incidencia sigue ABIERTA — fila sin rectificar). Runbook §11g: sección 7 (procedimiento de rectificación). PROCESO_CAMBIOS_PRODUCCION.md: sección de rectificación (incl. límite: 73/100 no rectificables). RISK-REGISTER MD+JSON v2.18 (movimiento documental, sin cambios de estado; consistencia verificada por el escáner).
- Evidencia `audit-evidence/ledger-hash-rectification-20261215/`: battery-result.json + ANTES/DESPUÉS + risk-scan comparativo rama/main.

## Estado final

Fila 104 INTACTA y SIN rectificar · 7 FICHERO_DESCONOCIDO intactos · R-21 LOTE 1 cerrado (fila 113 intacta) · R-21 LOTE 2 independiente · producción SIN ninguna escritura · mecanismo implementado, probado en aislado (15/15 + concurrencia + 29/29 + fidelidad 7/7 + higiene 0) y entregado por PR para su fusión; aplicación productiva §11g pendiente de autorización independiente del propietario.
