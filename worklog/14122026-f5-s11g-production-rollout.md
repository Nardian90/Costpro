# Worklog — 2026-12-14 · ADNEGOCIO-F5-S11G-PRODUCTION-ROLLOUT-001

**Misión:** ejecución autónoma, controlada y verificada de las migraciones productivas del plan F5 §11g (dictamen GO de la puerta de seguridad ADNEGOCIO-F5-S11G-PRODUCTION-SAFETY-GATE-001), bajo la autorización general condicionada del propietario.
**Rama:** `docs/f5-s11g-production-rollout-20261215` (worktree aislado desde `main` `d2401f683f` — post PRs #1839/#1840 verificados fusionados por API).
**Canal productivo:** Management API `POST /v1/projects/wthkddeleylijmonclxg/database/query`, guard CP-INFRA-019 doble flag (`ALLOW_PROD=read-only ALLOW_PROD_WRITE=I_UNDERSTAND` + `--confirm-prod`); toda sonda READ-ONLY con `ALLOW_PROD=read-only`.
**Reglas:** orden del runbook innegociable (A1→A2→A2b→A3→A4→B→C1→C2; CxC antes de R-08/R-09); FAC-0009 no se toca; `20261208120000` nunca literalmente; R-21 `20261213140000` expresamente excluida; sin DOWN automáticos; parada segura ante divergencias.

## Fase 0 — Preflight (reconstrucción del estado real)

- `origin/main` = `d2401f683f` (merge PR #1840 — puerta de seguridad §11g); PR #1839 (merge `6144e35b1`) y #1840 verificados FUSIONADOS por API. PRs abiertos: solo #1841 (responsive, 0 archivos de migración — ventana quieta para migraciones confirmada).
- Runbook `RUNBOOK-APLICACION-S11G.md` leído íntegro; expediente F5 (PRODUCTION-PREFLIGHT.md §1-§10.7) releído completo; SHAs de las 8 migraciones re-verificados idénticos al dictamen (efe2a3c6/7dfa34a9/6b2cb72d/b8da6efb/61375b82/09bbea8e/4ea9c625/c7b59a9f).
- Auditoría READ-ONLY de producción re-ejecutada (`s11g-safety-gate-prod-audit.mjs`): estado == §10.6 exacto (ledger 99/103; 7 operaciones ausentes; firma /36 sin guards; FAC-0009 intacto; 0 conflictos clave final; 109/109 con proveedor; volumetría 1.072/1.134/4.583/15.416/1).
- Worktree aislado (`/home/z/my-project/s11g-rollout`); checkout de otra misión (`Costpro` en `fix/arch-r36-branch-protection`) intocado.
- Salud productiva previa: `costpro4.vercel.app/api/health` 200 OK (Vercel READY con deploy de `d2401f683f`).

## Fase 1 — Respaldo y recuperación (condición de entrada)

- pg_dump lógico completo vía pooler IPv4 de sesión (`aws-1-us-east-1.pooler.supabase.com:5432`; conexión directa db.* es IPv6-only e inalcanzable desde el sandbox): 13.566.448 bytes, custom -Fc, 4m57s, sha256 `671e545d88787e14…`.
- **Prueba de restauración REAL** en entorno aislado: PostgreSQL 17.12 portable (debs Debian extraídos sin root, initdb local puerto 55432); roles de plataforma recreados; esquemas public+auth+storage+supabase_migrations+app_time restaurados — único error: publicación `supabase_realtime` (objeto de plataforma, inofensivo). **Conteos idénticos a producción** (ledger 99, receipts 109/109 con factura, transacciones 1.072, pay_tx venta 1.134, fin_entries 4.583, fin_movements 15.416, clientes locales activos 1, auth.users 36, índice B1 vivo) y **par FAC-0009 byte a byte idéntico**.
- Backups de plataforma Supabase: lista VACÍA y backup manual no soportado en el plan → el volcado lógico es la vía de recuperación verificada (evidenciado).
- Copia cifrada para el propietario: `costpro-prod-backup-20261214.zip` (zip con passphrase de BD del propietario, sha256 `d122ebdae96db0eb…`).
- **Volcado fresco pre-B** (17:34-17:39 UTC): 13.588.354 bytes, sha256 `55bcb7b2a57b024e…`, TOC íntegro.

## Fase 2 — P3: re-sincronización de CostproE2E

- Capa regenerada (manifiesto 266 tramo, sha `846c29af…`, `--check` MATCH) → `reset-remote-e2e-db.mjs --apply-replay`: **7 migraciones pendientes aplicadas (266/266)**, centinela re-instalado, guard normal OK.
- `verify-e2e-fidelity.mjs --mode=full`: **7/7 PASS** (671 idénticas + 19 declaradas).
- Suite E2E de regresión en CI (dispatch `e2e-isolated` sobre main, run 49342343551): 250/252 — 2 fallos por **429 Too many requests** de Supabase en el helper checkout (transitorio; sin fallo funcional). Re-ejecución (run 49344617161): **252/252 PASS** + higiene net delta 0 (teardown net-zero verificado).
- Batería R-07 re-invocada post-resync: fail-closed correcto — la aislada YA tiene la correctiva (no re-roda sin restaurar el PRE; el script lo exige).

## Fase 3 — Tanda A (A1→A2→A2b→A3→A4)

Aplicador nuevo `scripts/s11g-apply-step.mjs` (patrón archsec-*-apply-prod: PRE fail-closed → aplicación una llamada → POST fail-closed → ledger idempotente; evidencia `audit-evidence/s11g-rollout-*.json`).

- **A1 vales 17:28:29** — PRE 2/2; HTTP 201; POST 2/2 (fn 1 overload, ACL anon=f/auth=t). Ledger 104 (ver discrepancias: sha transcrito mal en el INSERT manual inicial — no corregible por diseño solo-adición+UNIQUE(version); veracidad restablecida en §11.1-¹ del expediente; resto de filas con sha computado).
- **A2 correctiva R-07 17:30:40** — PRE 4/4 (B1 vivo, fns ausentes, 0 colisiones clave final, par FAC-0009 presente); HTTP 201; **POST 8/8**: índice final UNIQUE, B1+R-07 retirados, funciones IMMUTABLE, register_reception /11 única con precheck `normalize_supplier_key`, ACL espejo, **FAC-0009 byte a byte intacto**. Ledger 106.
- **A2b constraint 17:31:23** — PRE 2/2; HTTP 201; constraint presente+validada; controles vivos: INSERT NULL con factura → **23514**; INSERT `'   '` → **23514**; sin factura sin proveedor → permitido (residuo del control eliminado con DELETE acotado por id+condiciones; receipts de vuelta a 109). Ledger 107. (La sonda INSERT inicial del aplicador tenía SQL propio inválido — corregida y verificada manualmente; el fallo era del probe, no de la migración.)
- **A3 R-16 17:33:13** — PRE 2/2; POST 3/3 (funciones normalize + idx UNIQUE parcial ci + idx name_norm). Ledger 108.
- **A4 R-19 17:33:36** — PRE 2/2; POST 4/4 (guard + 2 triggers BEFORE UPDATE + create_sale_v2 intacto). Ledger 109.

## Fase 4 — Tanda B (CxC, la más sensible)

- Ventana quieta verificada en vivo: **0 ventas en 24 h**. Volcado fresco pre-B tomado. PRE 4/4 fail-closed (firma /36 ÚNICA, columnas ausentes, regla CP-AR-001 ausente, 1.072 transacciones).
- Aplicación 17:39:29 UTC (HTTP 201, 3,4 s, transaccional).
- **POST 9/9 + verificación contable ampliada:** columnas con CHECK; firma **/37 única** (p_transfer_pending DEFAULT false — sonda del aplicador con typo `p.oid`/`pp.oid`, verificada manualmente posición 865 + DEFAULT false en cuerpo); regla VENTA v2 CP-AR-001 activa (notas `CP-AR-001`, status active); register_sale_receivable_payment; **backfill 1.072/1.072 paid**; fin_compute_metrics con cob_pendiente_cup; **fin_entries 4.583 y fin_movements 15.416 sin cambios netos**; reconciliación GLOBAL paid_amount = Σ payment_transactions: **1.072/1.072 exactos**; humo contable read-only: `fin_compute_metrics('VENTA', última venta, 'reconocimiento', NULL)` OK con cob_pendiente_cup=0 (invariante I1b). Ledger 110.

## Fase 5 — Tanda C (C1→C2, orden estricto)

- **C1 R-08 17:41:16** — PRE fail-closed 2/2 (firma **/37** viva de B — la garantía anti-overload funcionó como diseño; guard ausente); POST 3/3 (firma /37 única, guard §13.8 presente, §13.8b aún ausente). Ledger 111.
- **C2 R-09 17:41:41** — PRE 2/2 (§13.8 presente de C1, §13.8b ausente); POST 2/2 (firma /37 única, **AMBOS guards §13.8+§13.8b**). Ledger 112.

## Fase 6 — Verificación integral (§8)

- **Ledger:** 107 filas (99+8); `ledger-sync-check`: «**Sondas de efectos: 0 migraciones aplicadas sin registrar**»; 7 FICHERO_DESCONOCIDO preexistente (CP-MASTER-001-G* + log-unification) — deuda histórica sin cambio por esta misión, documentada aparte.
- **FAC-0009 final:** par intacto byte a byte (ids, proveedores, importes, fechas, updated_at sin cambios).
- **Fidelidad E2E FULL post-aplicación: 7/7 — 682 idénticas + 7 declaradas** (antes: 671+19): el drift stream-ahead §11g desapareció; producción == stream. Las 7 declaradas restantes: helpers del aislado + firma canónica + 2 de R-21 (no aplicada, fuera de alcance).
- **risk-scan --strict:** OK; registro actualizado **R-07/R-08/R-09/R-16/R-19 → VERIFIED** (MD+JSON mismo commit, v2.16; consistencia MD↔JSON verificada por el escáner).
- **Surface re-exportado** desde LIVE: 238 funciones (sha256 `002b828c…`; +2 nuevas), 238/238 representadas, 0 divergencias bloqueantes.
- **ci-gate-allowlist.json:** `create_sale_v2/36` y `register_reception/11` RETIRADAS con nota (8→6 en source_of_truth_baseline) — drift resuelto de verdad.
- **Salud productiva:** 200 OK tras cada tanda y al cierre.

## Fase 7 — Documentación y cierre (este PR)

- Expediente F5: nueva §11 (registro real de ejecución, precondiciones, tabla por paso, verificación integral, no-ejecutados).
- Runbook: §6 registro de ejecución (historial intacto).
- RISK-REGISTER.md v2.16 + risk-register.json: 5 riesgos → VERIFIED.
- ROADMAP.md: F5 marcada APLICADA/VERIFICADA (OLA 2 cerrada).
- Evidencias movidas a `docs/audits/ADNEGOCIO-ARCH-FIN-F5-001/evidence/s11g-rollout/`.
- Este worklog.

## Discrepancias detectadas y resolución

1. **Fila 104 del ledger (sha256 mal transcrito)** — INSERT manual inicial con cola del hash errónea; imposible de corregir (trigger solo-adición 55006 + UNIQUE(version) aplicada); veracidad restablecida: sha verdadero documentado en §11.1-¹ + evidencia; resto de filas con sha computado programáticamente (el aplicador corregido lo calcula siempre del archivo).
2. **Suite E2E 250/252 (429 rate limit)** — transitorio de Supabase; re-ejecución 252/252 sin cambios de código.
3. **Sondas del aplicador con SQL propio defectuoso (2 casos)** — A2b INSERT-in-FROM inválido; B `p.oid`/`pp.oid`: ambas corregidas y verificadas manualmente; los fallos eran de los PROBES, no de las migraciones.
4. **Residuo del control vivo de A2b** (INSERT válido sin factura, permitido por diseño) — eliminado con DELETE acotado (id + condiciones), receipts de vuelta a 109.
5. **Huecos de id 105** en el ledger — INSERT fallido no persistente (secuencia), cosmético.

## Riesgos que permanecen abiertos (no causados por esta misión)

- R-21 (SEC-002) LOTE 1 `20261213140000` PENDIENTE de tanda (su propia misión; expresamente excluida aquí) + resto del backlog R-21 (huecos reales 19-21 según conteo stream/producción).
- R-33 (opción A/B del propietario), R-13 (vale 1 paso), R-35 (rotación de credenciales) y demás abiertos del registro (17 OPEN).
- Deuda histórica del ledger-sync-check (7 FICHERO_DESCONOCIDO preexistentes).

## Estado final por operación

A1 ✅ VERIFIED · A2 ✅ VERIFIED (R-07) · A2b ✅ VERIFIED (con A2) · A3 ✅ VERIFIED (R-16) · A4 ✅ VERIFIED (R-19) · B ✅ VERIFIED (CxC) · C1 ✅ VERIFIED (R-08) · C2 ✅ VERIFIED (R-09). R-21: PENDIENTE (fuera de alcance). Producción saludable; FAC-0009 intacto; ledger completo.
