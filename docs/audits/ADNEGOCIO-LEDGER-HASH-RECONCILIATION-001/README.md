# ADNEGOCIO-LEDGER-HASH-RECONCILIATION-001 — Rectificación auditable de hashes del ledger de migraciones

**Fecha:** 2026-12-15 · **Rama:** `feat/ledger-hash-rectification-20261215` (worktree aislado desde `main` `026a7c921` = merge PR #1844)
**Alcance:** mecanismo general, auditable y append-only para rectificar hashes de migraciones históricas del `production_migration_ledger` SIN alterar los registros originales + detección de discrepancias por `ledger-sync-check`.
**Producción: CERO escrituras.** El canal productivo se usó exclusivamente en modo READ-ONLY (Management API §11g). La aplicación del mecanismo y la rectificación concreta de la fila 104 quedan pendientes de autorización §11g independiente.

---

## 1. Dictamen forense de la fila 104 (misión §3)

Consulta a producción EXCLUSIVAMENTE en modo READ-ONLY (evidencia completa en §Evidencia).

### 1.1 Datos exactos de la fila (lectura directa 2026-12-15)

| Campo | Valor |
|---|---|
| `id` | **104** |
| `version` | `20261201120000` |
| `file` | `supabase/migrations/20261201120000_vales_salida_editar_revision.sql` |
| `sha256` ALMACENADO | `efe2a3c671864207b41bfedea5de669965aa8498cf2734597b1db314f18d5c56b` |
| `applied_at` | `2026-12-14 17:29:06.482079+00` |
| `mechanism` / `applied_by` | `owner_authorized_management_api (§11g)` / `owner_authorized:f5-s11g-rollout` |
| `status` | `applied` (única fila de esa versión — sin duplicados ni reconstrucciones) |

### 1.2 Hash del archivo canónico (bytes crudos, sin normalizar)

- SHA-256 recomputado sobre los bytes del archivo en el working tree (main `026a7c921`): **`efe2a3c671864207cb84721888e8d5b8bea51b5742dcf6039a4fd56ae3add686`** (8.945 bytes).
- Idéntico al SHA-256 del **blob de Git** `faedfd7026c21f45279bda03fe9733c476fbdd51`.
- Historial Git del archivo: **UN único commit** — `355a2b3acf01a4f36b79205226dba33936de9284` (2026-12-01 18:19:59 +0000, +162/−0). **El archivo JAMÁS cambió tras su creación.**
- Prefijo común con el valor almacenado: `efe2a3c671864207` (16 hex) — la cola diverge.

### 1.3 Tres hashes, tres verdades distintas

| Concepto | Valor | Qué lo demuestra |
|---|---|---|
| Hash del archivo ACTUAL (canónico) | `…207cb84721888e8d5b8bea51b5742dcf6039a4fd56ae3add686` | sha256sum del blob actual — verificable por cualquiera |
| Hash REGISTRADO en la fila 104 | `…207b41bfedea5de669965aa8498cf2734597b1db314f18d5c56b` | lectura directa del ledger |
| Hash REALMENTE APLICADO en producción el 2026-12-14 | **no demostrable criptográficamente desde el ledger** (el registrado es erróneo y la BD no guarda los bytes ejecutados) | convergencia de evidencia documental (ver 1.4) |

### 1.4 Causa de la divergencia: ERROR DE TRANSCRIPCIÓN en el INSERT manual inicial

Evidencia convergente (no una única prueba):

1. **El archivo es inmutable desde 2026-12-01** (un solo commit en toda su historia) → la divergencia NO procede de un cambio posterior del archivo.
2. El INSERT de la fila 104 fue **manual** (la evidencia del paso A1 es solo `--check`; el aplicador `s11g-apply-step.mjs` con sha computado programáticamente se creó DESPUÉS — las 8 filas restantes del rollout F5 y la 113 de R-21 lo usaron, ver LEDGER-FILA-104-INCIDENCIA.md §3).
3. El prefijo común de 16 hex `efe2a3c671864207` es **exactamente el patrón de un error de digitación al transcribir a mano**: los primeros dígitos bien copiados, la cola desviada.
4. La aplicación §11g del 2026-12-14 usó el **archivo completo del repo en UNA llamada transaccional** (mecánica del canal, §10.2 del expediente F5); el blob aplicado es, con toda la evidencia disponible, el blob actual.
5. El efecto de A1 es verificable EN VIVO independientemente del hash: RPC `update_vale_salida_pending(uuid, jsonb, uuid, text, uuid)` presente con 1 overload, ACL anon=f / authenticated=t (re-verificado 2026-12-15 en esta misión, solo lectura).

**Dictamen:** discrepancia de la clase *error de transcripción del hash al registrar la aplicación* (la 1ª de las hipótesis del encargo). **Límite de lo demostrable:** qué bytes exactos se ejecutaron históricamente NO puede probarse criptográficamente a partir del ledger (el registro quedó viciado precisamente por el error que se rectifica); se establece por convergencia documental: el hash correcto del archivo aplicado es `efe2a3c671864207cb84721888e8d5b8bea51b5742dcf6039a4fd56ae3add686`. No se intentó rectificar la fila 104 (§10 del encargo).

### 1.5 Hallazgo adicional: la fila 104 NO es la única — hay 5 discrepancias de hash en filas applied

La simulación del control de hashes propuesto (antes de implementarlo) reveló que **el comprobador actual nunca comparaba sha256** y existían 4 discrepancias más invisibles:

| Fila | Versión | Clase | Causa demostrada |
|---|---|---|---|
| **22** | `20261113120300` | Transcripción (1 carácter: `5ef519…` vs `5ef719…`) | archivo inmutable desde 2026-11-13 (commit único 8ea1254f7); INSERT de regularización m017 manual |
| **25** | `20261113120600` | Transcripción (1 carácter: `5b` vs `5c`) | ídem (mismo lote m017) |
| **73** | `20261120120000` | **Archivo evolucionado tras la aplicación** | el hash almacenado coincide EXACTO con la versión intermedia del archivo en el commit `e961cf9b9`; el archivo tuvo 17 commits durante el desarrollo de CP-FIN-003 (PR #1665) y siguió evolucionando tras aplicarse |
| **100** | `20261209010200` | **Variante productiva documentada** | el propio `notes` de la fila lo declara: se aplicó una VARIANTE PRODUCTIVA del cuerpo (`/36` sin `p_transfer_pending`, 5 cláusulas ERRCODE retiradas) distinta de la versión del stream (`/37`); hash almacenado 48fb3509 ≠ hash del stream c4acf25e |
| **104** | `20261201120000` | Transcripción (16 hex bien, cola desviada) | §1.4 |

**Distinción crítica para el uso del mecanismo (misión §4 «no ocultar una divergencia real»):** las filas 22, 25 y 104 son errores DE REGISTRO (el hash almacenado miente sobre los bytes aplicados) — son rectificables honestamente con el mecanismo. Las filas **73 y 100 NO lo son**: el hash almacenado es el registro HONESTO de bytes que difieren del archivo actual del repo; **rectificarlas al hash canónico falsificaría la historia aplicada** y queda expresamente fuera del contrato del mecanismo (su gobernanza —p. ej. documentar la divergencia legítima o fijar el archivo de la variante— es decisión separada del propietario, fuera del alcance de esta misión).

## 2. Investigación previa: NO existe mecanismo oficial de rectificación de hash

Revisados (misión §4): migración de creación `20261106130000` + trigger `trg_production_migration_ledger_append_only` (mensaje oficial del sistema: una reversión es fila NUEVA `rolled_back`), `PROCESO_CAMBIOS_PRODUCCION.md`, Runbook §11g, patrón `reconstructed_historical` (filas 84-90, migración `20261130120000`), expedientes F5/R-21 e incidencia LEDGER-FILA-104-INCIDENCIA.md §4. **Conclusión (coincide con la incidencia):** el contrato del sistema cubre reversiones y reconstrucciones históricas, NO correcciones de hash de filas `applied`; reutilizar esos status para otro propósito viola su semántica. Se diseña un mecanismo aditivo propio.

## 3. Diseño del mecanismo append-only (misión §4)

### 3.1 Ciclo de vida documentado por separado (estados del ledger de rectificaciones)

| Estado | Dónde vive | Quién lo activa |
|---|---|---|
| **Estado original del ledger** | `production_migration_ledger` (intacto, inmutable) | — |
| **Rectificación propuesta** | Este expediente + diseño + migración versionada (mecanismo entregado, 0 filas) | esta misión (hecho) |
| **Rectificación autorizada** | `production_migration_ledger_rectification_authorizations` (fila INSERT con la frase literal del propietario, acotada a fila+versión+hash original EXACTOS) | propietario (§11g, futuro) |
| **Rectificación aplicada y verificada** | `production_migration_ledger_rectifications` (INSERT con `supersedes`) + `ledger-sync-check` → `MATCH_RECONCILED` | operación §11g (futuro) |

### 3.2 Objetos creados (migración `20261215120000_ledger_hash_rectification_registry.sql`)

- **`production_migration_ledger_rectification_authorizations`** — fase AUTORIZADA: `authorization_ref` (único), `owner_statement` (transcripción literal), `authorized_via`, `target_ledger_row_id`, `target_version`, `target_stored_sha256` (acotación exacta de la discrepancia autorizada), `authorized_at`, `created_by`, `notes`.
- **`production_migration_ledger_rectifications`** — fase APLICADA: `authorization_ref` (un solo uso, UNIQUE), `ledger_row_id` (FK a la fila original), `version`, `file`, `stored_sha256` (copia del valor erróneo — evidencia), `corrected_sha256`, `hash_algorithm` (solo sha256), `reason`, `evidence`, `rectified_by`, `supersedes` (cadena de sustitución), `created_at`.

### 3.3 Invariantes impuestos por LA BASE DE DATOS (no por convención de aplicación)

| Invariante | Control |
|---|---|
| No modificar/borrar la fila original | trigger del ledger preexistente (55006) + el mecanismo NO toca la tabla |
| Solo-adición de la evidencia | 2 triggers statement-level BEFORE UPDATE OR DELETE (ERRCODE **55006**) sobre AMBAS tablas nuevas |
| Sin autorización no hay rectificación | trigger `trg_rectifications_validate` exige autorización existente con alcance EXACTO (fila+versión+hash original); la autorización misma se valida al INSERTARSE (trigger `trg_rectification_auth_validate`: fila real + versión + hash almacenado exactos) |
| Sin duplicados ni ambigüedad | índice único parcial `(ledger_row_id) WHERE supersedes IS NULL` (una raíz por fila) + único parcial `(supersedes) WHERE supersedes IS NOT NULL` (cadena lineal, sin bifurcaciones) + trigger con error explícito `ERR_RECT_DUPLICATE_ROOT` |
| La rectificación corresponde al archivo declarado | trigger exige `version`/`file` de la rectificación == los de la fila original referenciada |
| El hash corregido coincide con el archivo canónico | la BD no puede leer el repo → lo impone `ledger-sync-check` (`RECONCILIATION_INVALID` si `corrected_sha256` ≠ sha256 de los bytes canónicos) + gobernanza: solo el propietario autoriza cada fila+hash |
| No ocultar divergencias reales | el comprobador valida TODO el contrato (cadena íntegra, stored == valor real, autorización viva, corrected == canónico) y clasifica en 5 estados; filas 73/100 NO son rectificables honestamente (§1.5) — documentado como límite del contrato |
| Sustitución sin editar evidencia previa | fila NUEVA con `supersedes` → ambas permanecen; el comprobador sigue la cadena hasta la CABEZA |
| Una autorización = un uso | `UNIQUE (authorization_ref)` en la tabla de rectificaciones |
| Sin acceso anónimo/aplicación | RLS habilitado SIN políticas en ambas tablas (deny-all; escritura solo service_role/postgres vía canal §11g) |

### 3.4 Cómo se sustituye una rectificación errónea en el futuro

Nunca se edita ni borra: se emite una autorización NUEVA y una fila NUEVA con `supersedes = <id anterior>`; el historial completo queda (r1 errónea + r2 correcta), la cadena es lineal por los índices únicos, y `ledger-sync-check` valida hasta la cabeza (`MATCH_RECONCILED` solo si la cabeza declara el hash canónico; si otra fila pretendiera bifurcar, `RECONCILIATION_INVALID`).

## 4. Comportamiento de `ledger-sync-check` — antes y después (misión §11.6)

**ANTES** (evidencia `ledger-sync-check-ANTES-20261215.txt`): version/file/status contra el repo + sondas de efectos; **NO comparaba sha256 en ningún camino** — las 5 discrepancias eran INVISIBLES; los 7 FICHERO_DESCONOCIDO bloqueantes (deuda histórica); resultado: FALLO con 7 bloqueantes.

**DESPUÉS** (evidencia `ledger-sync-check-DESPUES-20261215.txt`, ejecutado contra producción read-only):

- Nuevo **CONTROL DE HASHES** para filas `applied` con archivo canónico (sha256 de bytes crudos, resolución por ruta exacta → versión → basename): **93 MATCH · 5 HASH_MISMATCH · 0 RECONCILIATION_INVALID · 0 MATCH_RECONCILED**.
- Registro de rectificaciones consultado con degradación DECLARADA: si las tablas aún no existen en producción (migración pendiente §11g), las discrepancias se reportan como HASH_MISMATCH (fail-closed); otro error de consulta es FATAL (exit 4).
- **Los 7 FICHERO_DESCONOCIDO conservan su identidad y clasificación byte a byte** (misma sección, mismas 7 filas; solo el título ganó la aclaración «deuda histórica preexistente, sin cambio en su clasificación»).
- Sondas de efectos: 0 migraciones aplicadas sin registrar (igual que antes).
- Resultado: FALLO con 12 bloqueantes (7 históricos + 5 hash reales ahora visibles — el gate sigue fail-closed ante discrepancias sin resolver).
- Estados por fila: `MATCH` / `MATCH_RECONCILED` / `HASH_MISMATCH` / `FILE_UNKNOWN` / `RECONCILIATION_INVALID` (lógica pura en `scripts/ops/ledger-sync-check-logic.mjs`, probada por vitest).

## 5. Batería de pruebas (misión §6) — 15/15 + concurrencia

- **BD aislada CostproE2E** (`scripts/e2e/ledger-rectification-battery.mjs`, evidencia `battery-result.json`): fase transaccional BEGIN…ROLLBACK con centinela `e2e_is_isolated_db()` — T2 (discrepancia sin rectificación), T3 (rectificación válida aceptada), T4b (corrected==stored rechazado por CHECK), T4c (autorización con hash/versión/fila erróneos rechazada), T5 (fila inexistente), T6/T6b (versión/archivo incorrectos), T7 (sin autorización), T8 (UPDATE bloqueado 55006), T9 (DELETE bloqueado 55006), T10 (duplicación bloqueada), T11 (sustitución trazable append-only), T13 (manipulación de autorización bloqueada), T14 (autorización reutilizada bloqueada 23505), T15 (fila original byte a byte intacta). RESTORE: net delta 0 verificado en llamada independiente.
- **Concurrencia real**: dos llamadas PARALELAS (cada una transacción implícita única) compiten por la misma raíz → **exactamente 1 gana** (índice único parcial), la perdedora aborta ÍNTEGRAMENTE (ni siquiera queda su autorización — cero escrituras parciales, verificado); esquema desechable limpiado con DROP SCHEMA.
- **Comprobador (vitest, 29/29)**: `src/__tests__/ops/ledger-sync-check-states.test.ts` (estados 1-7, 10-14 + resolución canónica + hash de bytes crudos contra el archivo real de la fila 104) + `src/__tests__/migrations/ledger-hash-rectification-registry.test.ts` (contrato estático de la migración).
- **Replay canónico**: migración incluida automáticamente por el manifiesto determinista (267/267, `--check` MATCH) y aplicada REALMENTE a la aislada por `reset-remote-e2e-db.mjs --apply-replay`.

## 6. Gates (misión §7)

| Gate | Resultado |
|---|---|
| Batería específica CostproE2E | **PASS** (15/15 BD + concurrencia + net delta 0) |
| Tests unitarios del comprobador (nuevos) | **29/29 PASS** |
| Suite E2E smoke (aislada, filtro CI) | **140/140 PASS** (88 + re-ejecución de los 3 de UI que fallaron SOLO por binario de Chromium ausente en el sandbox; instalación y re-run verdes) |
| Higiene E2E | `data-hygiene-guard` **PASS — net delta = 0** (residuos preexistentes de sesiones anteriores limpiados con el barrido canónico `hard-cleanup`) |
| Fidelidad FULL | **7/7 PASS** — 684 idénticas + 8 declaradas (5 helpers e2e_* + las 3 funciones trigger del mecanismo, solo-E2E hasta §11g) |
| TypeScript (`tsc --noEmit`) | **PASS** (exit 0) |
| ESLint | **PASS** (0 errores; los .mjs de scripts/ fuera del alcance por diseño) |
| `check-writers` | **OK** (batería nueva en isolationProtected; comprobador read-only re-documentado; _updated acumulativo) |
| `risk-scan --strict` | 17/17 checks ok (esquema válido, MD↔JSON consistentes) — exit 1 por **6 riesgos OPEN preexistentes, IDÉNTICOS a main** (R-23/R-30/R-32/R-34/R-35/R-36; demostrado ejecutando el escáner sobre main limpio 026a7c921); **cero hallazgos nuevos** de esta misión |
| Manifiesto replay | **MATCH** (267, `--check` sin deriva) |
| SQL Security Gate (local, estático) | checks generados y estructuralmente íntegros; RLS habilitado en las 2 tablas nuevas (deny-all) |
| Escaneo de secretos del diff | **0 coincidencias** (ver cuerpo del PR) |
| Build (`bun run build`) | ejecutado por CI en el PR (idéntico al de main: sin cambios de aplicación) |

## 7. Estado final exigido por el encargo (misión §8)

- La **fila 104 continúa INTACTA** (verificado por lectura read-only antes y después de toda la misión: mismos valores en todos los campos).
- La discrepancia histórica **NO se ha ocultado**: ahora es VISIBLE y bloqueante en `ledger-sync-check` (HASH_MISMATCH) en lugar de invisible.
- El mecanismo está **implementado y probado en aislado** (batería + replay + fidelidad + unidad).
- La rectificación de la fila 104 **NO ha sido autorizada ni aplicada** (0 filas de datos en las tablas nuevas; 0 escrituras productivas).
- Los **7 FICHERO_DESCONOCIDO** permanecen como deuda histórica separada (identidad y clasificación conservadas).
- **R-21 LOTE 1 continúa cerrado** (su migración y fila 113 no se tocan; R-21 sigue OPEN con LOTE 2 pendiente, trabajo independiente).
- Filas 22/25 (transcripción) y 73/100 (variantes/evolución documentadas): **nuevas discrepancias detectadas por el control de hashes**, documentadas en §1.5, SIN rectificar ni modificar — su gobernanza queda a decisión del propietario (las 73/100 expresamente fuera del contrato del mecanismo).

## 8. Procedimiento §11g futuro (cuando el propietario autorice)

1. Aplicar la migración `20261215120000` a producción por el canal gobernado (Management API, archivo completo en UNA llamada).
2. Para la fila 104: INSERT de autorización (frase literal del propietario acotada a fila 104 + versión `20261201120000` + hash original `efe2a3c671864207b41bfedea5de669965aa8498cf2734597b1db314f18d5c56b`) → INSERT de rectificación (`corrected_sha256 = efe2a3c671864207cb84721888e8d5b8bea51b5742dcf6039a4fd56ae3add686`, algoritmo sha256, reason/evidence apuntando a este expediente).
3. Verificar con `ledger-sync-check`: la fila 104 debe pasar a `MATCH_RECONCILED` y los bloqueantes deben bajar de 12 a 11; las filas 22/25/73/100 siguen HASH_MISMATCH hasta su propia gobernanza.

## Evidencia

`audit-evidence/ledger-hash-rectification-20261215/`: `battery-result.json` (batería completa con fases A/B) · `ledger-sync-check-ANTES-20261215.txt` · `ledger-sync-check-DESPUES-20261215.txt` · `risk-scan-strict-20261215.json` · `risk-scan-strict-MAIN-base-20261215.json` (comparativa preexistente).
