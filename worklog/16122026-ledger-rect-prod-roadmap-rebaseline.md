# Worklog — 16/12/2026 — ADNEGOCIO-LEDGER-HASH-RECTIFICATION-PRODUCTION-ROADMAP-REBASELINE-001

**Misión:** aplicar en producción (con autorización expresa del propietario §11g) el mecanismo de rectificación de hashes del ledger ya fusionado (PR #1845) y las rectificaciones append-only de las filas 22, 25 y 104 (solo errores de transcripción); verificar con `ledger-sync-check`; rebaselinear el ROADMAP maestro de `ADNEGOCIO-ARCH-GLOBAL-001` al estado real; PR documental + merge condicional; informe final.

**Resultado: PARCIALMENTE CERRADA (2/3 rectificaciones aplicadas; fila 104 BLOQUEADA por limitación del mecanismo — clasificada, documentada y sin forzar)** + roadmap rebaselineado.

---

## 1. Reconstrucción del estado (dos sesiones)

Esta misión se ejecutó en DOS sesiones de la misma tarea (la primera se interrumpió por agotamiento de contexto a mitad del paso productivo):

**Sesión 1 (2026-12-15, reconstruida por sus artefactos):**
- Worktree propio `/home/z/my-project/ledger-rect-worktree` (hoy eliminado — su evidencia se perdió con él; se re-generó evidencia fresca en la sesión 2).
- Forense read-only de las filas 22/25/104 (script `scripts/forense-filas-rectificacion.sh` en el sandbox del dueño, no commiteado).
- Respaldo lógico pre-mecanismo `costpro-prod-full-20261215-pre-rectificacion.dump` (13.100.634 bytes, sha256 `6b807011…` verificado íntegro hoy) + zip cifrado al propietario.
- **DDL `20261215120000` aplicado a producción** (Management API §11g, UNA llamada transaccional, 2026-12-15 14:00:22 UTC) → **fila 114** del ledger (sha256 computado programáticamente `161cb0bd…`).
- **3 autorizaciones insertadas** (14:00:40/49/56 UTC): `RECTAUTH-20261215-22-1`, `-25-1`, `-104-1` — frase literal del propietario, acotadas a fila+versión+hash original exactos.
- **Rectificaciones 22 y 25 insertadas** (14:06:43 / 14:06:51 UTC).
- Sesión interrumpida ANTES de insertar la rectificación de la fila 104.

**Sesión 2 (2026-12-16, esta):**
- PART I: `origin/main` real = `a7b13d04c` (PR #1851 merge; el ancla conocida `57e93c77` es ancestro). PRs #1843–#1853 verificados por API: todos MERGED excepto **#1848 (landing cinematográfica) ABIERTO/blocked** (CI `c6ef51971` fallido + re-run en curso; hallazgos Codex sin resolver) — clasificado como trabajo ajeno EN CURSO, no tocado. Main verde (8/8 check-runs SUCCESS). Worktree nuevo `wt-ledger-rect` + rama `docs/ledger-rect-prod-roadmap-rebaseline-20261216` desde `a7b13d04c`.
- Reconstrucción del estado productivo por sondeo read-only (Management API): tablas del mecanismo PRESENTES (RLS, 0 políticas), 3 autorizaciones, 2 rectificaciones, fila 114 `applied`. Se confirma que la sesión 1 se cortó justo antes de la rectificación 104.

## 2. Forense read-only re-verificado (sesión 2)

- Hashes canónicos recalculados sobre main `a7b13d04c`: `20261113120300` = `3d0b1e49…ef719d92f14e9` ✓ == corrected de rect#1; `20261113120600` = `7d4fb088…ccd15c42…` ✓ == corrected de rect#2; `20261201120000` = `efe2a3c671864207cb847…add686` ✓ == corrected autorizado de la 104; DDL `20261215120000` = `161cb0bd…` ✓ == fila 114.
- Historia Git: los 3 archivos tienen UN único commit desde su creación (`8ea1254f7` para 22/25 — 2026-11-13; `355a2b3ac` para 104 — 2026-12-01) → la divergencia es de REGISTRO (transcripción), no de evolución del archivo.
- Diferencia exacta: fila 22 un carácter (posición 53, `5ef519→5ef719`); fila 25 un carácter (posición 41, `…5b42…→…5c42…`); fila 104: **hash almacenado de 65 caracteres** (prefijo 16 hex correcto; 46 posiciones divergen a partir de la 16 — el error incluyó la INSERCIÓN de un carácter).

## 3. Respaldo y restauración verificados (sesión 2)

- Volcado lógico fresco pre-rect104: `costpro-prod-full-20261216-pre-rect104.dump` (13.121.153 bytes, sha256 `dd6bee356c6b18a5e2d5c700ad2f40982d475b3447165d1b768a03f35c8fb9c7`) — representa el estado post-DDL + rect 22/25 (F5 + R-21 + mecanismo incluidos).
- Restauración REAL en instancia aislada local PG 17.12 (cadena de herramientas reconstruida en `tools/pgdeb/` — la de la sesión 1 estaba fuera de `my-project` y se perdió): **13/13 conteos idénticos** (ledger 109 · autorizaciones 3 · rectificaciones 2 · receipts 109 · receipts_ref 109 · transactions 1.075 · payment_transactions 1.258 (+1.137 sale) · fin_entries 4.589 · fin_movements 15.434 · stores 5 · customers 3 · products 453) + par **FAC-0009 intacto** (md5 de fila completa idéntico) + hash de integridad del ledger idéntico (`d729f99f…`).
- **Incidencia de instrumento corregida:** el control FAC-0009 de la primera pasada usaba `r.total` (columna inexistente) y su PASS era falso (ambas consultas fallaban vacías); se invalidó, se re-hízo con `total_cost` + md5 de fila completa y quedó PASS legítimo (documentado en `backup-restore.txt` §8b).
- Avisos de restauración (2.073 líneas) clasificados como exclusivos del entorno (357× rol `authenticated`, 15× `service_role`, 8× `costpro_transaction_adjuster`, 1× `costpro_snapshot_restorer`, extensión `supabase_vault` + `vault.secrets`): sin impacto en datos — probado por los conteos y hashes.
- Copia cifrada al propietario: `download/costpro-prod-backup-20261216-pre-rect104.zip` (sha256 `227cf057…`, integridad del zip verificada).

## 4. Aplicación productiva (sesión 2 — paso restante)

- **PRE fail-closed 12/12** (`scripts/lrr/insert-rect104.mjs --dry-run`, evidencia `insert-rect104-PRE-dryrun.txt`): fila 104 existe y coincide versión/archivo/hash almacenado; autorización `RECTAUTH-20261215-104-1` presente con alcance exacto y SIN usar; sin rectificación previa (raíz 0); tabla presente.
- **INSERT transaccional (BEGIN…COMMIT en UNA llamada Management API §11g): RECHAZADO por el propio contrato** — `rectifications_sha256_format CHECK (stored_sha256 ~ '^[0-9a-f]{64}$')`: el valor almacenado real mide 65 caracteres. El trigger I4 (`stored == valor real`) y el CHECK son contradictorios para esta fila → **la rectificación de la fila 104 es estructuralmente imposible con el mecanismo actual**.
- **Clasificación (sin improvisar SQL ni tocar protecciones):** fila 104 → BLOQUEADA POR LIMITACIÓN TÉCNICA DEL MECANISMO. La autorización queda sin usar. Camino documentado: migración futura que amplíe el CHECK (p. ej. `^[0-9a-f]{64,128}$`) + re-batería + test de contrato actualizado + autorización §11g del propietario (M2 del roadmap rebaselineado).
- **Rollback limpio verificado** (`insert-rect104-POST-rollback.txt`): 2 rectificaciones (22/25), 0 usos de la autorización 104, fila 104 intacta.

## 5. Verificación y pruebas (sesión 2)

| Control | Resultado |
|---|---|
| Catálogo del DDL en producción (tablas/RLS/triggers/índices/CHECKs) | **15/15 OK** (`probe-ddl-verify`) |
| `ledger-sync-check` ANTES de la rectificación 104 (con 22/25 ya aplicadas) | 94 MATCH · **2 MATCH_RECONCILED** · 3 HASH_MISMATCH · 0 RECONCILIATION_INVALID — FALLO fail-closed 10 bloqueantes (esperado) |
| `ledger-sync-check` DESPUÉS (estado final) | idéntico: 94/2/3/0 + 7 FICHERO_DESCONOCIDO históricos = **10 bloqueantes** |
| Batería aislada CostproE2E (re-ejecutada) | **LEDGER-RECTIFICATION-BATTERY-PASS** (15/15 + concurrencia exactamente 1 ganadora + net delta 0) |
| Vitest (estados del checker + contrato de la migración) | **29/29** (18+11) |
| Fidelidad E2E FULL | **6/7** — las 3 funciones trigger del mecanismo ahora idénticas (686 idénticas + 5 declaradas; antes 684+8); única divergencia: `fn_validate_document_transition` (stream-ahead de R-12 `20261215150000`, PR #1851, pendiente de su propio §11g — AJENA a esta misión) |
| `check-writers` | OK (377 escritores declarados y verificados) |
| `risk-scan --strict` | **18/18 ok, exit 0** (37 riesgos: 19 VERIFIED · 17 OPEN · 1 ACCEPTED — sin cambios de estado) |
| Salud productiva | `costpro4.vercel.app/api/health` → **200 OK** |

## 6. ROADMAP rebaselineado (PART III)

`docs/audits/ADNEGOCIO-ARCH-GLOBAL-001/ROADMAP.md` reescrito como hoja de ruta maestra única: resumen ejecutivo · panel de estado con 6 columnas (`Área · Misión · Estado · Evidencia · Trabajo restante · Prioridad`) · vocabulario de 7 estados con evidencia obligatoria · detalle por líneas (OLA 1/2 cerradas en producción; OLA 3 parcial; OLAS 4-5; línea Responsive & UX con 5 pilotos cerrados y pendientes medidos; registro de riesgos; fidelidad) · deudas técnicas/dependencias/decisiones del propietario (8 decisiones listadas) · disciplina de métricas (sin porcentaje global inventado; bloques fechados) · **M1-M5 priorizadas con 10 campos** y recomendación única **M1: aplicación productiva §11g de R-12** (restaura fidelidad 7/7, cierra regla CRÍTICA DOC-001 en producción, batería ya verde, radio mínimo). Historial de actualizaciones conservado íntegro.

## 7. Documentación actualizada (PART IV §14)

- `docs/audits/ADNEGOCIO-LEDGER-HASH-RECONCILIATION-001/README.md`: cabecera + **§9** (aplicación productiva completa, dos sesiones, hallazgo 65-chars, respaldo, pruebas) + evidencia ampliada.
- `docs/audits/ADNEGOCIO-ARCH-FIN-F5-001/RUNBOOK-APLICACION-S11G.md`: §7 con nota de ejecución (2026-12-16).
- `docs/OPERATIONS/PROCESO_CAMBIOS_PRODUCCION.md`: sección de rectificación con estado productivo real.
- `docs/quality/business-rules/RISK-REGISTER.md` + `risk-register.json`: movimiento v2.19 → v2.20 (sin cambios de estado de riesgos).
- `docs/audits/ADNEGOCIO-ARCH-GLOBAL-001/METRICS.json`: bloque fechado `estado_rectificacion_ledger_2026_12_16`.
- Evidencia completa: `audit-evidence/ledger-rect-prod-20261216/` (26 archivos).

## 8. Seguridad

- Producción escrita ÚNICAMENTE por el canal §11g Management API y SOLO en el paso autorizado (INSERT de la rectificación 104); el rechazo del CHECK dejó el estado intacto (transaccional).
- Filas 73/100, 7 FICHERO_DESCONOCIDO y todo el SQL histórico: SIN tocar (verificado por sondeo post-intento).
- Credenciales extraídas en runtime del archivo del propietario; nunca impresas, commiteadas ni dejadas en `.git/config` (push por URL efímera). El diff del PR se escanea por secretos antes de abrir.
- Respaldo al propietario cifrado con la frase acordada; sin credenciales en el zip o logs.

## 9. Incidencias

1. **Sesión 1 perdida:** su worktree y evidencia fueron eliminados fuera del ciclo del PR; se reconstruyó el estado por sondeo productivo read-only + artefactos supervivientes (dump + scripts del sandbox) y se re-generó TODA la evidencia fresca en `audit-evidence/ledger-rect-prod-20261216/`. El estado productivo heredado se verificó independientemente antes de continuar (catálogo 15/15 + hashes == main).
2. **PASS falso de FAC-0009** (columna inexistente `r.total`): detectado, invalidado y re-hecho correctamente (md5 de fila completa).
3. **Fila 104 bloqueada:** rechazo del CHECK por hash de 65 caracteres — clasificado como limitación del mecanismo (hallazgo nuevo: la transcripción insertó un carácter); sin forzar ni improvisar; camino futuro documentado (M2).
4. **pg_restore con `--exit-on-error`** abortaba en `supabase_vault` (extensión exclusiva del entorno): retirado el flag y clasificados los avisos; la fidelidad de datos se prueba por conteos + hashes.

## 10. Integración y merge

- **PR documental: #1854** — 5/5 checks SUCCESS sobre el head original `3fc20bdd8` (Vercel Preview, TypeCheck+Lint+Unit+Build, Security Audit, E2E Aislado, Unit & Integration).
- **Evento a mitad de ventana:** el PR ajeno #1848 (landing) se fusionó a `main` (`9831b5311`, 2026-12-15 17:10 UTC) mientras corrían los checks del #1854 → `mergeable_state=behind`. Se integró `main` en la rama con **merge commit** `0fdbf7a06` (sin solapamiento de archivos: el landing toca UI/docs/e2e scripts, 0 migraciones — sin impacto en la evidencia de esta misión) y se actualizó el ROADMAP (fila landing → COMPLETADA EN CÓDIGO). Checks re-ejecutados sobre el head final antes del merge condicional.
