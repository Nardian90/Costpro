# Worklog — 12/12/2026 — ADNEGOCIO-ARCH-ROADMAP-F5-REBASELINE-001: actualización del roadmap y preparación de F5

**Misión:** actualizar el roadmap oficial y las métricas con todos los cierres recientes (OLA 1,
F4, pilotos PILOT-007..010, riesgos R-08/R-09/R-16/R-19), rebaselinar F5 sobre el conjunto real de
migraciones candidatas y ejecutar el preflight READ-ONLY de ARCH-FIN-F5 con un plan de aplicación
gobernada listo (no ejecutado).
**Rama:** `docs/arch-roadmap-f5-rebaseline-20261212` desde `main` `98f745aa634fcedd8c5aafc53b96688996d1ad34`
(worktree independiente `/home/z/my-project/f5-work`; el checkout principal del sandbox pertenece a otra
misión y NO se tocó). Cero escrituras productivas en toda la operación.

## Fase 0 — Preflight y continuidad

- Estado GitHub verificado por API: `main` = `98f745aa6` (2026-12-12T20:37:32Z) — coincide con la
  referencia del encargo. **0 PRs abiertos.** Merges confirmados: #1813 (F3), #1816 (F1+F2), #1817
  (D1-D4), #1819/#1820 (cierres + R-36), #1821 (F4, merge `d73a8efb4`), #1814 (R-08, merge
  `689d54f5c`), #1818 (R-09, merge `600946c5`), #1824 (R-16, merge `cdc32748c`), #1828 (R-19, merge
  `1d1aed35d`), #1822/#1825/#1826/#1827/#1829 (cierres documentales del registro de riesgos).
- Worklogs leídos: arch-global-001, arch-sec-f1-f2, arch-sec-f3, arch-sec-d1-d4, arch-e2e-f4,
  r08-integration-repair, r08-owner-authorized-merge, r09-integration,
  r09-owner-authorized-merge-closure, r19-price-role-enforcement, 13122026-r09-final-closure. R-16 sin
  worklog dedicado: su cierre está registrado en el RISK-REGISTER v2.5 (PR #1825) y en la fila SOLVED
  con evidencia (batería aislada 13/13). Pilotos: expedientes PILOT-007..010 + merges verificados en
  `git log` (§ Fase 1).
- `RISK-REGISTER.md` v2.11 / `risk-register.json` leídos (sin modificar): 37 riesgos — 14 VERIFIED ·
  5 SOLVED (R-07, R-08, R-09, R-16, R-19) · 0 IN_REVIEW · 18 OPEN (incl. 17/18 según escáner) ·
  1 ACCEPTED. R-36 VERIFIED.

## Fase 3 — Preflight READ-ONLY de ARCH-FIN-F5 (producción + CostproE2E)

**Mecanismo:** Management API `/database/query` (HTTPS, patrón del repo `scripts/r19/…`) — SOLO
SELECT (catálogos pg_proc/pg_indexes/pg_trigger/information_schema + agregaciones GROUP BY/HAVING).
Cero DDL/DML/aplicaciones. Evidencia: `docs/audits/ADNEGOCIO-ARCH-FIN-F5-001/evidence/`.

| Verificación | Resultado |
|---|---|
| Ledger producción | 99 filas (max id 103); última = D1-D4; **ninguna de las 7 candidatas registrada**; fila 85 intacta (CP-MASTER-001-G1, reconstructed_historical) |
| `supabase_migrations` prod | Residuo histórico (última versión 2026-06-15); no es el mecanismo autoritativo |
| `create_sale_v2` producción | **/36**, sin `p_transfer_pending`, sin guards R-08/R-09, sin §13.8 |
| `create_sale_v2` stream (main) | **/37 + ambos guards** (última re-emisión = R-09 20261211130000) |
| `create_sale_v2` CostproE2E | /37 + guard R-08 + §13.8, **guard R-09 AUSENTE** — hallazgo §4 del expediente |
| CxC en producción | columnas/marcadores/regla v-cxc ausentes (0 filas fin_rule_versions); backfill futuro: 1.072 transacciones; payment_transactions sale: 1.134 |
| Vales en producción | `update_vale_salida_pending` ausente; 0 vales pending |
| Receipts en producción | `normalize_invoice_key` e índice ausentes; índice exacto B1 vivo; **1 conflicto de datos: FAC-0009 (2 recibos, tienda 5e6fe821…)** |
| R-16 en producción | funciones/índices ausentes; 0 conflictos de ci normalizada; 1 cliente local activo |
| R-19 en producción | función/triggers ausentes |
| E2E replay state | 276 filas / 271 aplicadas; vales (pos. 242)/CxC (243)/receipts (252) aplicadas con SHA == main; **R-08/R-09/R-16/R-19 sin fila** (última = 259, D1-D4) |
| E2E objetos vivos | R-16 y R-19 presentes; R-08 (guard) presente; **R-09 NO aplicada persistentemente** → drift no declarado E2E↔stream que el gate FULL detectaría |

**Dictamen:** las 7 migraciones requieren aplicación gobernada §11g; dependencia estructural
CxC → R-08 → R-09 (overload /36↔/37 documentado); conflicto bloqueante único: FAC-0009.

## Fase 4 — Plan de aplicación gobernada (preparado, NO ejecutado)

Incluido en `docs/audits/ADNEGOCIO-ARCH-FIN-F5-001/PRODUCTION-PREFLIGHT.md` §7: precondiciones
globales (resolución FAC-0009, respaldo, snapshot PRE, re-sincronización de la aislada), tandas A
(vales/receipts/R-16/R-19), B (CxC aislada), C (R-08 → R-09), PRE/POST por migración,
verificación de `create_sale_v2` (/37 + ambos guards), comprobaciones de integridad financiera
(conteos fin_entries/fin_movements, backfill), validación R-16/R-19, reconciliación del ledger (7
filas §11g), evidencia §11g por paso y rollback compatible por cambio (quirúrgico primero; respaldo
solo si el propietario decide revertir CxC completa).

## Fases 1-2 — Roadmap y métricas

- `ROADMAP.md`: F4 marcada EJECUTADA/CERTIFICADA (PR #1821 `d73a8efb4`; 674+12; FULL 7/7; CI 3/3;
  nómina 36/36; E2E 252/252; net delta 0). **F5 rebaselined** sobre las 7 candidatas con estado
  individual, dependencias, conflicto FAC-0009 y plan §7 del expediente; próxima misión recomendada
  pasa de F4 a **F5 (aplicación gobernada §11g)**. OLA 3: PILOT-007..010 completados (merges
  `5c3eecbfb`/`6cae398be`/`c9434905b`/`ef7a689ee`) con nota «OLA 3 NO terminada» (F6/F7/F8
  abiertos; F6a-F6e separados, sin iniciar). Sección nueva «Riesgos recientemente cerrados» (R-07/
  R-08/R-09/R-16/R-19 SOLVED, VERIFIED pendiente §11g). Orden recomendado actualizado con la
  secuencia F5 → F6 → F11 → F7 → F8 → F9/F10 → F12-F16.
- `METRICS.json`: línea base del 2026-12-09 conservada íntegra (incluido el valor histórico 5 de
  migraciones pendientes, con nota de lectura actualizada); nuevo bloque `estado_post_f4_cierres`
  (2026-12-12) con fidelidad F4, riesgos cerrados, **migraciones pendientes = 7**, separación
  deuda original/resuelta/pendiente y nota de mediciones no repetidas (sin porcentajes globales
  inventados).

## Fase 5 — Entrega documental

- Expediente nuevo: `docs/audits/ADNEGOCIO-ARCH-FIN-F5-001/PRODUCTION-PREFLIGHT.md` + `evidence/`
  (2 JSON sanitizados; escaneo de secretos 0 coincidencias). Sin colección innecesaria de documentos.
- Este worklog.

## Validaciones locales (pre-commit)

- JSON válido (`python -c json.load`) para METRICS.json y evidence/*.json.
- Escaneo de secretos sobre el diff completo: `github_pat_`, `sb_secret_`, `sbp_`,
  `sb_publishable_`, `eyJhbGciOi`, contraseñas de BD → **0 coincidencias**.
- Diff exclusivamente documental (expediente + ROADMAP + METRICS + worklog): `git status` sin
  archivos de código/migraciones/permisos.
- Coherencia roadmap↔métricas↔expediente (7 candidatas; SOLVED vs VERIFIED; secuencia).

## Prohibiciones respetadas

- Cero escrituras productivas (solo SELECT); cero DDL/DML; cero aplicaciones; ledger intacto;
  funciones productivas intactas; E2E intacta (read-only también); F6/F7 no iniciados; R-08/R-09/
  R-16/R-19 no reabiertos; RISK-REGISTER no modificado; commits directos a main: ninguno; checkout
  de otra misión: no tocado; suite 252/252 no repetida (sin razón técnica).

## Fase 6 — Revisión de calidad y re-verificación en vivo (2026-12-13, ronda 2)

Ronda de revisión pedida por el propietario mientras el CI espera la ventana horaria:

- **Re-verificación READ-ONLY en vivo (ronda 2):** todos los marcadores del preflight siguen
  intactos — ledger producción 99 filas/max 103, **0/7 candidatas con fila**, `create_sale_v2`
  producción /36 sin guards, 6 funciones clave ausentes, conflicto receipts 1 grupo (FAC-0009),
  triggers R-19 0; E2E ledger 8/58, replay 276/271, **4 sin fila** (R-08/R-09/R-16/R-19),
  `create_sale_v2` E2E /37 + R-08 sí + R-09 no, centinela true. Cero DDL/DML (solo SELECT).
- **Reconciliación main ↔ evidence:** 7/7 archivos de migración presentes en `main` con SHA-256
  idéntico al registrado en `evidence/f5-preflight-20261212.json`; última fila de replay E2E =
  posición 259 (D1-D4), como documenta el dossier §4.
- **Corrección documental (este commit):** el dossier §1 atribuía la fusión de receipts al
  PR #1821 (F4); la atribución exacta es **#1771** (vales+CxC, ADN-OPS), **#1807** (receipts,
  R-07) y #1814/#1818/#1824/#1828 (R-08/R-09/R-16/R-19); F4 no añadió archivos de migración
  al stream. Verificado con `git log --diff-filter=A` + API de PRs por commit. La distinción
  fusionadas/aplicadas del dossier era correcta; solo la cita de PRs se precisó.
- **Fallo de CI diagnosticado como PREEXISTENTE y horario (no del PR):** los dos jobs fallidos
  (Unit & Integration Tests; TypeCheck+Lint+Unit+Build) fallan por **un único test de 8062**:
  `operation_date válida (hoy)` en `src/__tests__/api/transfers-gateway-routes.test.ts`
  (PILOT-009, en main desde antes de este PR — **no está en el diff**). Mecanismo: el test
  calcula «hoy» con el reloj UTC del runner (`new Date().toISOString()` → 2026-12-13) y la
  ruta valida con `todayBusinessDay()` = hoy en **America/Havana** (2026-12-12 a las 02:3x
  UTC) → la fecha se rechaza como futura (422 ERR_FUTURE_OPERATION_DATE) cuando el test
  espera 200. Ventana de fallo: 00:00–05:00 UTC diarias (mientras la fecha UTC va adelantada
  a la de La Habana). tsc y eslint pasan; Security Audit, Vercel Preview y E2E Aislado SUCCESS.
  **Procedimiento acordado con el propietario:** tras las 05:00 UTC re-ejecutar SOLO los jobs
  fallidos sobre el SHA definitivo; sin cambios de código funcional ni ampliación del alcance
  del PR para «arreglarlo».
- **Revisión integral del diff (ronda 2):** 6 archivos, solo `docs/` + `worklog/`; 0 archivos de
  código/migraciones/permisos; escaneo estricto de valores reales de secretos (tokens completos,
  contraseñas) = **0 coincidencias** (las 2 alertas del escaneo literal son el propio texto del
  worklog que nombra los patrones escaneados).

## Fusión autorizada (§5 del encargo — fase de cierre de esta misión)

- Rama `docs/arch-roadmap-f5-rebaseline-20261212`; PR creado por API contra `main`.
- Fusión con **merge commit** + `expected_head_sha` (sin squash/rebase/force) bajo la autorización
  del propietario del encargo, con la puerta completa (checks obligatorios R-36 en SUCCESS y
  protecciones respetadas). Detalles y SHAs en la sección de cierre añadida tras la fusión.

## SHAs de trazabilidad

- `main` base: `98f745aa634fcedd8c5aafc53b96688996d1ad34` (post PR #1829).
- Head de la rama documental: (registrado en el PR).
- Merge commit: (registrado tras la fusión).
