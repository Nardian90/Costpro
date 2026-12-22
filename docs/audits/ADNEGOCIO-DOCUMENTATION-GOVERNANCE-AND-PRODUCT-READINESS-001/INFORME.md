# EXPEDIENTE — ADNEGOCIO-DOCUMENTATION-GOVERNANCE-AND-PRODUCT-READINESS-001

**Misión:** gobierno documental, centro de control de ingeniería y Product Readiness.
**Fecha:** 2026-12-22 · **Base:** `origin/main` `d982c8ce053c41345f309f34c57c522a2405072c`
(merge PR #1899; F7 fusionada en `1a66c87e1` el mismo día 12:46 UTC — verificado por API).
**Rama de trabajo:** `docs/documentation-governance-product-readiness-001` (worktree independiente;
el checkout principal del propietario en R36 NO fue tocado).
**Autorización:** ninguna §11g. 0 código funcional, 0 migraciones, 0 cambios de producción,
0 re-ejecuciones de GitHub Actions (cuota agotada — riesgo R-38).

---

## 1. Verificación previa (preflight)

| Verificación | Resultado |
|---|---|
| SHA real de `origin/main` | `d982c8ce0` (fetch autenticado, URL efímera, sin persistir PAT) |
| PR #1897 (F7 Finanzas) | **MERGED** 2026-12-22T12:46:05Z · merge commit `1a66c87e1` — ancestro de main: SÍ |
| PR #1899 (registro R-37/R-38 v2.36) | **MERGED** 2026-12-22T12:46:29Z · merge commit `d982c8ce0` — ancestro de main: SÍ (HEAD) |
| PR #1895 | cerrado sin merge (superseded) — correcto |
| PRs abiertos | 0 |
| Commits de estabilización en main | `8c98f572b` (fix P2 flag §8, 3 archivos) y `497995665` (identidad, commit vacío) — dentro de los merges |
| Vercel | producción **READY** sobre `d982c8ce` (dpl_2Y53mw, 2026-12-22) |
| Actions | todos los runs post-2026-12-20 23:59Z fallan al arranque (`runner_id=0`, 0 pasos) — R-38 |
| Último CI funcional verde | run 50691559001 (CI) + 50691559003 (Test Coverage) sobre `c2c78c176` (rama del fix R-37), 2026-12-20 22:56Z; triple verde en `fb6c9202` a las 22:57Z |

## 2. FASE I — Inventario documental

**Método:** censo programático completo (`scripts` de la misión: `doc_inventory.py`) con:
ruta, dominio, categoría preliminar, título (primer encabezado), bytes y último commit
(fecha/SHA/asunto). Resultado: **1.501 documentos (1.494 MD + 7 JSON/YAML de gobernanza) ·
13,6 MB** — censo del árbol PRE-misión (`main@d982c8ce`, generado antes de crear los documentos
de esta misión). Matriz completa en [INVENTARIO-CENSO.csv](./INVENTARIO-CENSO.csv).
**Corrección 002:** este expediente y la primera versión del centro de control declaraban
«1.501 documentos (1.479 MD + 7 JSON/YAML)», mezclando dos alcances: 1.479 corresponde a la
enumeración visible para `rg --files` (excluye `.github/` y `audit-evidence/**/download/`,
15 archivos versionados), mientras que el censo completo del árbol Git es **1.494 MD**.
Inventario de la rama del PR: 1.506 MD + 7 = **1.513** (+11 MD misión 001, +1 worklog
reconciliación 002). Reconciliación reproducible en [EVIDENCIA-METRICAS.md §9](./EVIDENCIA-METRICAS.md).

**Distribución por dominio:** Evidencias de auditoría 728 · Auditorías históricas (docs/audits)
505 · Base de conocimiento 74 · Worklogs 62 · Docs incrustados/otros 41 · Operación 12 ·
Auditoría global (canónico) 12 · Reglas de negocio/riesgos 12 · Decisiones 9 · resto ≤7 por
cluster.

**Clasificación documental aplicada** (criterios en `DOCUMENTATION-MAP.md` §2):
- **CANÓNICO (~33):** docs/governance/* (nuevo), docs/quality/business-rules/* (RISK-REGISTER
  v2.36 MD+JSON, catálogo, invariantes, STATE-MACHINES, política de certificación, modelo
  operativo del ciclo, TRACEABILITY-MATRIX, STANDARD-CP-BRA-001), ROADMAP.md, docs/decisions/*,
  docs/security/CSRF-RATE-LIMITING.md + fingerprint, docs/e2e/* (5), OPERACION_ENTORNO_LOCAL.
- **ACTIVO (~120):** docs/OPERATIONS/*, knowledge/*, workflows docs, BACKUP_RESTORE_FINAL,
  SECURITY_CI_GATE_*, MIGRATION-HISTORY…, VIEW_REGISTRY, mapa_vistas, guías.
- **HISTÓRICO (~1.297):** docs/audits/* (expedientes), audit-evidence/* (inmutable),
  worklog/* (62, cronológico), expedientes E2E, propuestas ejecutadas
  (R-36-BRANCH-PROTECTION-PROPOSAL).
- **OBSOLETO detectado:** `docs/branch-protection.md` (R-30: umbrales 80% vs reales 50/40/40/45
  — corrección asignada al ciclo AUTO, no ejecutada aquí por ser misión documental sin cambio
  de código… NOTA: es actualizable por una misión de docs; se registra como OI-027).
- **Badge README «Architecture Integrity 9.2/10»:** sin método vigente → retirado en esta
  misión (OI-030) y sustituido por enlace al centro de control.
- Ninguna contradicción numérica adicional encontrada entre fuentes canónicas activas
  (verificadas: ROADMAP ↔ risk-register.json v2.36 ↔ METRICS.json fechado 2026-12-09).

## 3. FASE II — Reconciliación de evidencias (métricas re-medidas)

Ver [EVIDENCIA-METRICAS.md](./EVIDENCIA-METRICAS.md) (comandos + salidas) y
`docs/governance/QUALITY-BASELINE.md` (presentación). Hallazgos clave:

1. **Todos los gates estáticos propios del repo PASS** sobre main actual (8/8, medidos local).
2. **ESLint: 0 errores / 1.717 warnings** (idéntico a la cifra histórica — deuda estable).
3. **tsc local NO ejecutable en sandbox** (exit 134, OOM con heap 2048/2600) — limitación
   documentada; compensada por Vercel READY (build con type-check) y por el último CI verde.
4. **Batería del fix P2: 13/13 PASS** sobre main (contrato 503 verificado localmente).
5. **`risk-scan --strict`: exit 1** — cola R-30/R-32/R-33/R-35/R-36. **Hallazgo nuevo:**
   la sonda R-33 apunta al fallback antiguo (`route.ts`) y F7 movió el INSERT a
   `src/server/finanzas/service.ts` → falso positivo estructural hasta actualizar la sonda
   (OI-003).
6. **Cifras históricas que NO se re-usaron como actuales:** 10.707 archivos / 351.316 líneas /
  689 migraciones / 7.501 tests / 5 vulnerabilidades / 7.8/10 — las actuales están en
  QUALITY-BASELINE con método (2.225 TS/TSX en src, 683 migraciones, 623 test files, 3
  advisories moderadas…). METRICS.json (2026-12-09) se conserva como fotografía fechada.
7. **R-36:** sonda remota con el PAT → HTTP 403 (el token fino no tiene permiso de
   administración) → verificación remota NO POSIBLE con este PAT; el estado VERIFIED se
   apoya en la verificación documentada del propietario (2026-12-12) + commits de main
   vía PR.
8. **R-35:** secreto real versionado confirmado (clave Google API como nombre de rama en
   `audit-evidence/20260911-rem-po-1-recovery/raws/03-remote-refs.txt`) — rotación pendiente.

## 4. FASE V — Reconciliación del estado de iniciativas

| Iniciativa | Estado declarado (ROADMAP pre-misión) | Estado REAL verificado (2026-12-22) |
|---|---|---|
| F6a–F6e (gateways) | COMPLETADAS EN CÓDIGO | Confirmado (merges #1876/#1879/#1882/#1884/#1886; línea base UI-Supabase 277 puntos medida local) |
| **F7 Finanzas** | «COMPLETADA EN CÓDIGO — merge pendiente» | **FUSIONADA EN MAIN** (merge #1897 `1a66c87e1`, 2026-12-22) con fix P2 — ROADMAP actualizado |
| F8 / F9 / F11 / F12–F15 | PENDIENTES | Confirmado (censo service_role actual: 50 archivos) |
| F10 CSRF/RL | COMPLETADA EN CÓDIGO | Confirmado (gate TS checks PASS local; docs/security/CSRF-RATE-LIMITING.md existe) |
| F16 | BLOQUEADA (decisión contable) | Confirmado |
| Pick3 (F6e) | Retirada integral ejecutada | Confirmado (0 referencias funcionales; objetos BD pick3_* persisten protegidos — decisión separada) |
| R-37 (OOM tsc CI) | VERIFIED (v2.36) | Confirmado con matiz: el run citado era el de E2E; el CI verde real es **50691559001** (OI-026) |
| R-38 (Actions arranque) | NUEVO, OPEN, HUMAN | Confirmado (runs post-23:59Z con `runner_id=0`, 0 pasos) |
| R-36 (branch protection) | VERIFIED | Verificación remota no posible con PAT actual (403); se apoya en evidencia documentada |
| Decisiones del propietario | §4.3 (9 abiertas) | Todas siguen abiertas — ninguna reabierta ni decidida aquí; registradas en OPEN-ITEMS (10 WAITING_OWNER) |
| Migraciones stream-ahead | (implícito en SOLVED≠VERIFIED) | **3 paquetes §11g pendientes: R-23/R-24/R-34** (OI-002) |
| M4/R-21 L2 | EN CURSO | Confirmado: fila 118 aplicada (2026-12-18); remanente bloqueado por R-28 |

## 5. FASE III–IX — Entregables creados

| Archivo | Contenido |
|---|---|
| `docs/governance/README.md` | Centro de control (navegación ≤2 niveles) |
| `docs/governance/PRODUCT-STATUS.md` | Estado ejecutivo con evidencias clasificadas |
| `docs/governance/OPEN-ITEMS.md` | Registro central: 29 ítems activos + 1 resuelto pendiente de verificación, 16 campos por ficha |
| `docs/governance/PRODUCT-READINESS.md` | 9 dimensiones + dictamen **READY WITH CONDITIONS** (ISO 25010 como referencia, sin certificación) |
| `docs/governance/QUALITY-BASELINE.md` | Métricas con fecha/SHA/método/alcance/exclusiones/limitaciones |
| `docs/governance/DOCUMENTATION-MAP.md` | Fuente de verdad por dominio + censo por categoría |
| `docs/governance/DOC-GOVERNANCE.md` | Procedimiento permanente (qué actualiza cada misión, reglas de cierre, vocabularios cerrados) |
| `docs/README.md` | Índice de documentación |
| `README.md` (raíz) | Sección «Centro de control» + badge Status; badge 9.2/10 retirado |
| `docs/audits/ADNEGOCIO-ARCH-GLOBAL-001/ROADMAP.md` | Actualizado: F7 fusionada (panel §2 + §3.4), registro v2.36 (§3.8), recomendación 2026-12-22, historial |
| `worklog/22122026-documentation-governance-001.md` | Worklog de la misión |
| Este expediente (INFORME + EVIDENCIA + CENSO CSV) | Auditoría y método |

**No modificados (y por qué):** worklogs históricos (inmutables), audit-evidence/ (inmutable),
METRICS.json (fotografía fechada 2026-12-09 — disciplina §5 del ROADMAP), risk-register (vía
ciclo diario, no por esta misión), `docs/branch-protection.md` (R-30: asignado al ciclo AUTO —
OI-027), ningún código funcional/migración/producción.

## 6. Problemas detectados durante la auditoría (registrados en OPEN-ITEMS)

- **OI-003** drift de sonda R-33 post-F7 (nuevo — medido).
- **OI-025** worklog ausente de la estabilización 2026-12-22 (nuevo).
- **OI-026** cita de run CI errónea en registro v2.36 (nuevo — verificado por API).
- **OI-030** badge README sin método (nuevo — corregido aquí).
- Confirmaciones: OI-002 (3 §11g pendientes), OI-001 (R-38), OI-007 (secreto versionado R-35).

## 7. Validaciones ejecutadas (locales, sin Actions)

1. Enlaces internos de los documentos nuevos/actualizados (script de misión) — ver
   EVIDENCIA-METRICAS §7.
2. JSON/YAML modificados válidos (no se tocó ninguno; census CSV validado).
3. Escaneo de secretos sobre el diff (0 coincidencias).
4. `git status` del checkout principal del propietario: SIN CAMBIOS (worktree aislado).
5. Consistencia ROADMAP ↔ registro v2.36 ↔ OPEN-ITEMS (estados y cifras cruzadas).

## 8. Limitaciones

- Sin acceso a BD de producción (cifras §11g citadas con su fecha como VERIFIED histórico).
- CI no ejecutable (R-38): sin verificación remota del propio PR documental (los checks
  arrancarán en rojo por infraestructura — registrado).
- Clasificación fina de 1.501 documentos heurística por clúster para los históricos (que no
  requieren clasificación fina: son inmutables); fina solo para canónicos/activos.

## 9. Siguiente misión recomendada (desde la evidencia)

**Misión de mantenimiento del ciclo + desbloqueo del propietario** (ver OPEN-ITEMS y ROADMAP
§6 actualizado): (1) propietario resuelve R-38 (billing); (2) ventana §11g para R-23/R-24/R-34;
(3) misión corta: sonda R-33 + doc R-30 + warning R-32 + worklog retrospectivo OI-025.
Después: F8 o F9 (autónomas, P3). Justificación: sin CI (R-38) y con el ciclo `--strict` en
rojo, la capacidad de verificación del producto está degradada — es el mayor riesgo real.

## 10. Adenda — Reconciliación (`ADNEGOCIO-DOCUMENTATION-GOVERNANCE-RECONCILIATION-002`, 2026-12-22)

Misión documental de corrección sobre el mismo PR #1900 (mismo expediente, sin PR paralelo).
Inconsistencias corregidas y evidencias en [EVIDENCIA-METRICAS.md](./EVIDENCIA-METRICAS.md) §9-§11:

1. **Censo:** «1.479 MD» era un alcance `rg` (excluye `.github/` y 13 archivos bajo
   `audit-evidence/20260828/download/` ignorados por patrón pese a versionados); censo real
   pre-misión **1.494 MD + 7 = 1.501**; rama del PR **1.513**. El CSV siempre fue el censo
   pre-misión (no contiene los documentos nuevos de la misión).
2. **Vista ejecutiva de OPEN-ITEMS:** 30→**29 activos** (el ítem 30 era OI-030 ya resuelto
   pendiente de verificación; P3 18→17); WAITING_OWNER reclasificado: 6 decisiones + 4
   acciones/autorizaciones operativas.
3. **OI-002 (R-23/R-24/R-34):** diferenciados por tipo de divergencia — R-23 versiona un guard
   ya vivo (no-op esperado), R-24 activa funcionalmente el liberador de reservas (única con
   efecto funcional visible), R-34 versiona RLS ya habilitado (no-op esperado); verificación
   en BD en vivo marcada PENDIENTE.
4. **OI-003 (sonda R-33):** mecánica precisada (fallback único en `risk-scan.mjs:495`);
   falso positivo estructural separado del riesgo de fondo (OI-017); la corrección de la
   sonda queda como tarea técnica independiente y NO garantiza `--strict` exit 0 (cola
   R-30/R-32/R-35/R-36-local).
5. **OI-007 (R-35):** rama remota con la clave como nombre verificada EXISTENTE hoy
   (1/1.589 refs, 2026-12-22; valor no reproducido); validez/revocación de la clave NO
   verificables por el agente; riesgo OPEN sin adelantar estado.
6. **QUALITY-BASELINE:** cifra MD corregida (1.494 con método) y contradicción R-36
   corregida (está VERIFIED; no hay P1 abiertos; OPEN máximos = P2).

Sin cambios funcionales: 0 código, 0 migraciones, 0 §11g, 0 ejecuciones de Actions (R-38).
Validación local completa (enlaces, cifras, CSV, secretos sobre el diff) — ver §11 del
worklog de la reconciliación.
