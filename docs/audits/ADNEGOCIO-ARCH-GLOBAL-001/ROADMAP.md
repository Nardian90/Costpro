# ROADMAP — Hoja de ruta post-auditoría ADNEGOCIO-ARCH-GLOBAL-001 (2026-12-09 · actualizado 2026-12-12)

> Misiones pequeñas, ordenadas por prioridad (seguridad → integridad financiera → aislamiento → gateways → consistencia → mantenibilidad). **Ninguna se implementa en la auditoría original.** Agrupadas por dependencias reales. Cada misión es independiente salvo dependencia explícita.
>
> **Actualización 2026-12-14 (ADNEGOCIO-R21-LOT1-PRODUCTION-ROLLOUT-001):** **R-21 SEC-002 LOTE 1 APLICADO EN PRODUCCIÓN** — migración `20261213140000` aplicada por canal gobernado §11g (aplicador `s11g-apply-step.mjs` paso `r21`; PRE 5/5, POST 8/8 + ampliado 17/17 con autorización en vivo: anon/no-miembro→42501, miembro/service_role→permitido), ledger **fila 113**, batería dedicada **19/19** pre y post en la aislada, **fidelidad FULL 7/7 con 684 idénticas + 5 declaradas** (antes 682+7 — las 2 RPC dejan de ser divergencia), allowlist 119→117, respaldo fresco con prueba de restauración real (conteos idénticos + par FAC-0009 intacto). **R-21 sigue OPEN (progreso parcial):** pendiente LOTE 2, 6 escritores en superficies certificadas (§6 fila 3) y predicados con actor explícito. Incidencia de auditoría documentada: fila 104 del ledger (A1 vales) con sha256 mal transcrito — **no corregida** (ledger append-only; evidencia `audit-evidence/r21-lot1-rollout-20261215/LEDGER-FILA-104-INCIDENCIA.md`). Ver `docs/audits/R-21-SEC002-AUTH-PRIMITIVE-LOT1-20261213/` §6-§7 y `worklog/14122026-r21-lot1-production-rollout.md`.
>
> **Actualización 2026-12-14 (ADNEGOCIO-F5-S11G-PRODUCTION-ROLLOUT-001):** **F5 APLICADA Y VERIFICADA EN PRODUCCIÓN** — las 8 operaciones del dictamen GO (A1/A2/A2b/A3/A4/B/C1/C2) ejecutadas por canal gobernado §11g con PRE/POST fail-closed, respaldo con prueba de restauración real, fidelidad E2E 7/7 (682 idénticas), suite aislada 252/252 y ledger completo (filas 104, 106-112); **R-07/R-08/R-09/R-16/R-19 → VERIFIED**. R-21 LOTE 1 `20261213140000` queda pendiente de su propia misión (excluida de F5). Ver §11 de `docs/audits/ADNEGOCIO-ARCH-FIN-F5-001/PRODUCTION-PREFLIGHT.md` y `worklog/14122026-f5-s11g-production-rollout.md`.
>
> **Actualización 2026-12-12 (ADNEGOCIO-ARCH-ROADMAP-F5-REBASELINE-001):** OLA 1 verificada y aplicada; F4 cerrada con certificación completa; riesgos R-08/R-09/R-16/R-19 SOLVED (VERIFIED pendiente §11g); F5 rebaselined sobre 7 migraciones candidatas con preflight de producción completado. Ver `docs/audits/ADNEGOCIO-ARCH-FIN-F5-001/PRODUCTION-PREFLIGHT.md`.

## OLAS DE EJECUCIÓN

### ── OLA 1 — SEGURIDAD P1 (ejecución inmediata, sin dependencias entre sí) ──

#### ARCH-SEC-F1 — Cierre BOLA cross-store en 2 rutas API — ✅ EJECUTADA, FUSIONADA Y VERIFICADA EN PRODUCCIÓN (ADNEGOCIO-ARCH-SEC-F1+F2-001, PR #1816 MERGED 2026-12-11 `cfe4e3db5`)
- **Problema:** `/api/inventory/estructura-costo` y `/api/received-services/analysis` aceptan `store_id` del cliente y consultan con service-role sin verificar membresía → cualquier usuario autenticado lee costos/comisiones/tasas de cualquier tienda.
- **Evidencia:** H-01 (DIAGNOSTICO §3; verificación de código de primera mano; estructura-costo/route.ts:27,35-90; received-services/analysis/route.ts:15,19; RPC get_product_cost_analysis sin auth-check — 20260625000001:172-207). Alcance probatorio: la ausencia de check está probada por inspección de código (determinista); NO se reprodujo con sesión real de producción (misión read-only); por eso esta misión DEBE cerrar el ciclo con la reproducción E2E de denegación.
- **Archivos:** 2 route.ts (+ opcional re-emisión de get_product_cost_analysis con gate interno si se elige la variante RPC).
- **Riesgo:** bajo (cambio de autorización en 2 GET; ninguna escritura).
- **Migraciones:** ninguna (la variante RPC exigiría 1 migración opcional §11g).
- **Tests obligatorios:** batería E2E de denegación cross-store (usuario tienda A → storeId B = 403) + test unitario del wrapper + BOLA contract test extendido a estas 2 rutas. La E2E de denegación es el criterio de aceptación principal: convierte el hallazgo (hoy probado solo por código) en explotación/rechazo verificados en runtime.
- **Criterio de aceptación:** 403 verificable E2E para no-miembro; batería existente sin regresión; gate BOLA actualizado.
- **Independiente:** sí.

#### ARCH-SEC-F2 — Cierre de lectura cross-store de idempotency_registry — ✅ EJECUTADA, FUSIONADA Y VERIFICADA EN PRODUCCIÓN (migración 20261210120000 aplicada a producción bajo CP-INFRA-019, ledger fila 102; PR #1816 MERGED 2026-12-11 `cfe4e3db5`; anon REST → 42501 re-verificado en el cierre del ciclo)
- **Problema:** política `FOR ALL TO authenticated USING true` hace legible el registro completo (1637 filas, resultados de operaciones incluidos) para cualquier usuario autenticado.
- **Evidencia:** H-02 (empírico: SET LOCAL ROLE authenticated → 1637/1637 filas; migración 20260810000012 con comentario que contradice la política).
- **Archivos:** 1 migración SQL (DROP POLICY + CREATE con filtro por tienda o revocación SELECT a authenticated y lectura vía RPC SD).
- **Riesgo:** medio — debe verificarse que ningún flujo legítimo lee esa tabla con rol authenticated (uso actual: check_idempotency SD + rutas server con service-role → seguro).
- **Migraciones:** 1 (§11g tras validar en E2E).
- **Tests obligatorios:** E2E de checkout/sync (idempotencia sigue funcionando) + test de denegación de lectura authenticated + sonda SET LOCAL ROLE → 0 filas.
- **Criterio de aceptación:** authenticated ve 0 filas; 148+ E2E de regresión PASS (especialmente sync/checkout idempotentes).
- **Independiente:** sí.

#### ARCH-SEC-F3 — Limpieza de audit_events (superficie muerta) — ✅ EJECUTADA, FUSIONADA Y VERIFICADA EN PRODUCCIÓN (ADNEGOCIO-ARCH-SEC-F3-001, migración 20261210130000 aplicada, ledger fila 101; PR #1813 MERGED 2026-12-11 `b778170d6`; RLS+0 políticas+anon 42501 re-verificados en el cierre)
- **Problema:** grants CRUD a anon+authenticated + política PERMISSIVE "Deny…" USING true PUBLIC (contradictoria) en tabla vacía sin triggers.
- **Evidencia:** H-03 (pg_policy + grants + 0 filas + 0 triggers).
- **Archivos:** 1 migración (REVOKE ALL a anon/authenticated/PUBLIC + DROP de las 2 políticas contradictorias o conversión a RESTRICTIVE).
- **Riesgo:** bajo (tabla sin uso — verificar con forense pg_stat como en CP-SEC-EXCHANGE-RATES).
- **Tests:** sonda anon (400/401), verificación de que ninguna ruta la toca (grep).
- **Criterio:** anon sin acceso efectivo; superficie declarada en expediente.
- **Independiente:** sí.

#### ARCH-SEC-D14 — Cierre D1-D4 de rutas alternativas PostgREST + RPC (dominio Servicios Recibidos) — ✅ EJECUTADA, FUSIONADA Y APLICADA A PRODUCCIÓN (ADNEGOCIO-ARCH-SEC-D1-D4-001, derivados de F1+F2 §2.4/§2.5; migración única `20261211120000`, ledger fila 103; PR #1817 MERGED 2026-12-11 `4d58e55e97`; batería E2E 20/20 net-zero; 11 superficies certificadas en vivo — worklog `11122026-arch-sec-d1-d4.md`)
- **Problema:** D1/D2 WITH CHECK unilaterales en `service_reception_links`/`service_cost_distributions` (INSERT cross-store por PostgREST directo), D3 RPC `get_product_cost_analysis` sin acote de tienda en el propio join de `scd` (importe contaminado), D4 `spol_read USING(true)` (lectura cross-store).
- **Evidencia:** hallazgos D1-D4 de ARCH-SEC-F1+F2-001 §2.4/§2.5 + PRE capturado en vivo en producción (2026-12-11).
- **Criterio cumplido:** D1/D2 → 42501 cross-store; D3 → importe externo excluido (70→0 en batería); D4 → invisible cross-store; RPC legítimo 50→50; contrato íntegro; net-zero; rollback documentado (reabre D1-D4 — solo decisión expresa del propietario).

### ── OLA 2 — FIDELIDAD DEL SISTEMA DE CERTIFICACIÓN (antes de la próxima misión funcional) ──

#### ARCH-E2E-F4 — Restablecer la fidelidad de la BD aislada (H-04) — ✅ EJECUTADA, FUSIONADA Y CERTIFICADA (ADNEGOCIO-ARCH-E2E-F4-001, PR #1821 MERGED 2026-12-11 `d73a8efb4`)
- **Problema original:** E2E difiere de producción en 9 funciones de autorización (familia payroll: has_store_access_as vs can_manage_payroll_as) pese a registro de replay "aplicada" con sha correcto; además la fila 85 del ledger (lote fin f2 20261128153000..153600) no dejó los cuerpos vivos correspondientes.
- **Resolución certificada (evidencia en el expediente):**
  - Reconciliación de la fila 85: registro fiel de una aplicación efectiva — 7/7 SHA == repo y efectos verificados en vivo en producción (gates de gestión 6/6, `fin_rule_scope_guard`, triggers de inmutabilidad, `amount_cup`, `fin_active_generation`, frenos TRUNCATE). Cero operación productiva pendiente por la fila 85.
  - Fidelidad restaurada en la aislada: **674 cuerpos idénticos + 12 divergencias declaradas** (2 cuerpos §11g stream-ahead `fin_compute_metrics`/`update_payment_status`; firma `create_sale_v2` /36↔/37; 3 funciones solo-E2E §11g; 5 helpers `e2e_*`; 1 solo-prod) — **cero drift no declarado** según el contrato de F4.
  - Gate de fidelidad nuevo `scripts/e2e/verify-e2e-fidelity.mjs` (FULL **7/7** con Management API; CI **3/3** con los 4 secrets del entorno) + spec `e2e/payroll-fidelity.spec.ts` en el fumador del workflow + verificador de nómina **36/36** (antes 16/36).
  - Suite E2E final sobre el HEAD definitivo: **252/252 PASS** (0 failed/flaky/skipped) · guardrail de higiene **net delta = 0**.
- **Cierre de H-04:** el P1 restante de la auditoría queda cerrado. Nota: la certificación «cero drift no declarado» quedó desfasada tras las aplicaciones de validación R-08/R-16/R-19 en la aislada sin registro de replay (hallazgo del preflight F5 §4); F5 re-sincroniza y re-certifica.
- **Nota histórica:** la causa operativa exacta (apilador del 14-nov) es irreconstruible; F4 corrigió el estado y añadió el guard.

#### ARCH-FIN-F5 — Reconciliación §11g de las 7 migraciones candidatas — PREFLIGHT COMPLETADO (2026-12-12); APLICACIÓN PRODUCTIVA PENDIENTE DE AUTORIZACIÓN GOBERNADA §11g — REBASLINED (ADNEGOCIO-ARCH-FIN-F5-001)
- **Problema:** migraciones del stream fusionadas a `main` pero NO aplicadas a producción ni registradas en el ledger §11g. **Lectura original (2026-12-09): «5 pendientes» — REFUTADA por F4:** `20261128153100` (fin f2) y `20261128153400` (fin f5) están APLICADAS en producción y cubiertas por la fila 85 del ledger (7/7 SHA verificados, efectos verificados en vivo) — no requieren operación productiva.
- **Alcance real rebaselined (7 candidatas, verificadas individualmente en vivo el 2026-12-12 — ver `docs/audits/ADNEGOCIO-ARCH-FIN-F5-001/PRODUCTION-PREFLIGHT.md`):**
  1. `20261201120000` — vales de salida (edición de pendientes): `update_vale_salida_pending` ausente en producción.
  2. `20261201130000` — cuentas por cobrar: columnas `payment_status`/`paid_amount`, lógica 3.2B (`cob_pendiente`/ACT_CXC), `register_sale_receivable_payment`, regla VENTA v2 y **cambio de firma `create_sale_v2` /36→/37** — ausentes todas en producción.
  3. Receipts identidad normalizada — **paso productivo: correctiva `20261213120000`** (supersede §11g de `20261208120000`, que permanece intacta en el stream y NO se ejecuta literalmente en producción): `normalize_invoice_key` e índice final ausentes en producción (el exacto B1 sigue vivo). **FAC-0009 resuelto POR DISEÑO el 2026-12-13** (identidad definitiva = tienda + proveedor normalizado + factura normalizada; 0 conflictos bajo la clave final; las dos recepciones históricas intactas — decisión del propietario, misión R-07 fusionada vía PRs #1832/#1833).
  4. `20261209120000` — R-08: guard `ERR_PAYMENT_DISTRIBUTION_MISMATCH` ausente del cuerpo vivo (producción /36).
  5. `20261211130000` — R-09: guard `ERR_COMPONENT_TRANSFER_REFERENCE_REQUIRED` ausente del cuerpo vivo.
  6. `20261212130000` — R-16: funciones de normalización e índices de dedup ausentes; 0 conflictos de datos.
  7. `20261212200000` — R-19: trigger `catalog_guard_clerk_price_lock` y guards de precio ausentes.
- **Estado (2026-12-14):** **LAS 8 OPERACIONES APLICADAS Y VERIFICADAS** (A1/A2/A2b/A3/A4/B/C1/C2; ledger filas 104, 106-112, mecanismo `owner_authorized_management_api (§11g)`); FAC-0009 intacto; backfill CxC 1.072/1.072 reconciliado; integridad contable sin cambios netos; fidelidad E2E FULL 7/7 con drift stream-ahead desaparecido; riesgos R-07/R-08/R-09/R-16/R-19 VERIFIED. Estado previo (histórico 2026-12-12): NINGUNA de las 7 estaba aplicada; última fila de ledger = 103. En CostproE2E: vales/CxC/receipts aplicadas con fila de replay; R-08/R-16/R-19 con efectos vivos pero sin fila de replay; **R-09 NO aplicada de forma persistente en la aislada** (hallazgo del preflight: desincronización a corregir dentro de F5 antes de re-certificar).
- **Dependencia estructural:** **CxC (`20261201130000`) es dependencia previa de R-08 y R-09** (la re-emisión /37 sobre una producción /36 crearía un overload — caso documentado). Orden cronológico del stream satisface todas las dependencias: vales → CxC → receipts → R-08 → R-09 → R-16 → R-19.
- **La firma `/37` y ambos guards R-08/R-09 se conservan como objetivo de la cadena de ventas** (estado final del stream: última re-emisión = R-09).
- **Riesgo:** alto (aplicación productiva contable) → exige autorización expresa del propietario, respaldo verificable, POST-checks de datos (conteos fin_entries/fin_movements, backfill de 1.072 transacciones) y E2E re-certificada post-estado. La «resolución previa del conflicto FAC-0009» de la redacción original quedó resuelta por diseño el 2026-12-13 (identidad con proveedor) — ya no es precondición.
- **Plan ejecutable listo (fase 4 de la misión de rebaseline):** tandas A (capa de datos aditiva: vales/receipts/R-16/R-19), B (CxC aislada), C (R-08 → R-09), con PRE/POST por migración, rollback por cambio y evidencia §11g — ver PRODUCTION-PREFLIGHT.md §7. **No ejecutado; pendiente de autorización.**
- **Criterio de cierre:** ledger al día (7 filas nuevas); firma /37 + ambos guards vivos en producción; surface re-certificado; E2E re-sincronizada y re-certificada; R-07/R-08/R-09/R-16/R-19 → VERIFIED.
- **Dependencias:** F4 ✓ completada (la certificación E2E post-aplicación confía en el pipeline).

### ── OLA 3 — CONSOLIDACIÓN DE GATEWAYS (dominio por dominio) ──

**Estado (2026-12-12):** pilotos de inventariado completados — **PILOT-007** (PR #1798 + cierre #1801, merge `5c3eecbfb`), **PILOT-008** (PR #1802 + cierre #1803, merge `6cae398be`), **PILOT-009** (PR #1808 + cierre #1809, merge `c9434905b`), **PILOT-010** (PR #1810, merge `ef7a689ee`; migración productiva `20261209000000`, ledger fila 97 §11g) — todos fusionados, certificados y verificados. La línea base UI-Supabase bajó de 438 a 293 puntos de intervención (ver METRICS). **OLA 3 NO está terminada:** persisten los objetivos globales de centralización (F6, F7, F8).

#### ARCH-GW-F6 — Retirar las 39 escrituras directas UI→tabla (paquetes por dominio)
- **Problema:** H-05 — 39 escrituras en 14 archivos bypassan los gateways. Reclasificadas en 6 categorías con evidencia RLS (DIAGNOSTICO §3 H-05): (a) `profiles.plan` ×1 — auto-elevación VERIFICADA COMO NO EXPLOTABLE el 2026-12-10 (trigger SEC-005 activo: 42501 COSTPRO_GUARD efectivo, dictamen Caso A en `docs/audits/ADNEGOCIO-ARCH-SEC-F1-F2-001/H05-SEC005-VERIFICATION.md`); (b) `ai_api_keys` ×3; (c) financieras `cash_closures`/`tax_configurations`/`products` ×6; (d) mensajería/config ×10; (e) pick3 huérfano ×19; (f) 2 RPC + 2 Storage aparte. H-05 completo reclasificado P1→P2 (deuda funcional/arquitectónica).
- **Evidencia:** DATA-ACCESS-MAP §2 + DIAGNOSTICO §3 H-05 (reconteo v2 + RLS/grants por tabla).
- **Empaquetado sugerido (cada sub-PR independiente):**
  - F6a **Config/Usuarios (P2 — antes P1)**: SettingsView plan (categoría a; trigger SEC-005 contiene la elevación, pero la escritura directa debe migrarse a gateway con verificación de autoridad explícita) + taxes/ai_keys → rutas /api/store-config/* con Zod + auditoría. La más sensible del paquete.
  - F6b **Catálogo**: SalesCatalogView/StoreCatalogView/recalculate-on-price-change → rutas existentes (visibility) + /api/catalog/products bulk.
  - F6c **Mensajería**: telegram/whatsapp ×6 tablas → gateway /api/telegram|whatsapp con store-membership (resuelve también H-08 anon-identity).
  - F6d **Caja**: cash-service → RPC de cierre (o ruta /api/cash-closures con servicio).
  - F6e **Limpieza pick3**: extracción/eliminación del módulo huérfano (23 archivos, 19 escrituras, factory service-role) — decisión de producto (¿se mantiene la lotería?): si se elimina, retirar también RPC/process_pick3_transaction y tablas (con expediente).
- **Riesgo:** medio (cambia el camino de escritura; comportamiento de negocio debe preservarse exacto).
- **Tests:** por paquete: E2E del flujo UI (mismo resultado), denegación sin sesión, contador UI Supabase gate decreciente.
- **Criterio:** 0 escrituras directas restantes (excepto auth+storage documentadas); línea base del gate actualizada a la baja. Nota: ninguna de las 38 no-plan permite escritura cross-tenant (RLS verificada por tabla) — la urgencia de cada paquete es de integridad/auditoría, no de fuga.
- **Independiente:** cada sub-paquete sí.

#### ARCH-GW-F7 — Servicio de dominio para finanzas (src/server/fin)
- **Problema:** dominio 4 fragmentado — sin servicio TS; caja triplicada (CashReportView 3.546 + /api/cash-report 775 + lib); /api/fin/** con if-chains de errores.
- **Evidencia:** DOMAIN-MATRIX #4; B-3.
- **Alcance mínimo viable:** mover /api/cash-report a servicio + excepciones tipadas (patrón recepciones/http.ts) + desmontar CashReportView en 3-4 subcomponentes.
- **Riesgo:** medio-alto (dominio financiero con 11 e2e existentes como red de seguridad).
- **Tests:** 11 e2e de finanzas + 90 unit sin regresión.
- **Dependencias:** después de F5 (estado contable al día).
- **Independiente:** parcial (no simultáneo con F8 del mismo dominio).

#### ARCH-GW-F8 — Normalización de rutas que escriben directo (67 rutas / ~40 tablas)
- **Problema:** H-06 — 67 rutas escriben con service-role sin RPC/servicio; 18 con createClient inline; 6 con singleton anon.
- **Evidencia:** B-2 §6.
- **Empaquetado:** por dominio (empezando por los de mayor riesgo financiero: stores, commissions, product-cost-sheets, fin config).
- **Riesgo:** medio; cada ruta es una autorización artesanal a rediseñar.
- **Tests:** batería de autorización por ruta (403/404 casos) + E2E de dominio.
- **Criterio:** contador de rutas con escritura directa → 0 (o excepciones documentadas); factory única de clientes.
- **Independiente:** por paquete.

### ── OLA 4 — CONSISTENCIA Y CONTRATOS ──

#### ARCH-CTR-F9 — Uniformización de validación y errores
- **Problema:** H-11 (15 .strict vs 27 .passthrough; 11 escrituras sin Zod) + 3 estilos de mapeo ERR_*→HTTP sin helper global.
- **Evidencia:** B-2 §3/§5.
- **Alcance:** helper central parse+error-map (patrón src/server/*/http.ts generalizado); .strict() por defecto en contratos nuevos; no reescribir los 122 schemas locales de golpe (gradual por dominio).
- **Tests:** contract tests por dominio migrado.
- **Independiente:** sí (gradual).

#### ARCH-CTR-F10 — CSRF y rate-limit en las 62+29 rutas de escritura restantes
- **Problema:** H-10 — 62 escrituras sin CSRF (grupos enteros: catalog ×14, material-requests ×6, inventory/stock ×10…) y 29 sin rate limit; validateOrigin acepta requests sin Origin.
- **Evidencia:** B-2 §7 (listas completas).
- **Riesgo:** bajo (añadir withSecurity); verificar clientes que no envían Origin (apps nativas — no hay evidencia de consumers sin navegador).
- **Criterio:** cobertura 100% de escrituras; test de rechazo sin Origin malicioso.
- **Independiente:** sí.

#### ARCH-BD-F11 — Higiene del contrato BD
- **Problema:** H-15 + H-14 + H-07 — 3 funciones deprecated vivas (y 2 firmas deprecadas adicionales), drift LIVE-vs-stream ×3 (cancel_transfer/2, create_received_service_v2/15, reset_store_data/2), rol ajustador con grants UPDATE latentes.
- **Evidencia:** DATABASE-SECURITY §4.2/§5; bd-prod-metricas.
- **Alcance:** 1-2 migraciones (DROP FUNCTION deprecated; REVOKE UPDATE del rol ajustador o política con filtro de tienda; re-emisión de las 3 funciones drift con el cuerpo del stream tras verificar que el stream es lo correcto) + decisiones de producto (¿cancel_transfer /2 o /3?).
- **Tests:** contract surface re-certificado + E2E de transferencias/recepciones/reset.
- **Dependencias:** coordinar con F5 (misma ventana §11g es más eficiente).
- **Independiente:** sí.

### ── OLA 5 — MANTENIBILIDAD Y RENDIMIENTO ──

#### ARCH-MNT-F12 — Código muerto frontend (59 huérfanos + shadcn stock + backups)
- **Problema:** H-17/H-23 — 59 archivos ≈10.052 líneas huérfanos (cost_sheet viejo ×15), 14 shadcn sin uso (2.594), 3 backups versionados, 2 rutas muertas, ViewType con IDs retirados.
- **Evidencia:** B-4 §4 (método y limitaciones documentados; cada borrado se re-verifica antes).
- **Riesgo:** bajo (borrados verificados; exige re-verificación de referencias dinámicas).
- **Tests:** build + suite unit + E2E smoke tras cada lote.
- **Empaquetado:** 3 lotes (cost_sheet viejo / shadcn+backups / rutas+ViewType).
- **Independiente:** sí.

#### ARCH-MNT-F13 — Duplicación estructural (espejo mensajería + pares de componentes)
- **Problema:** H-18 — espejo WhatsApp/Telegram 5.180 líneas; 5 pares homónimos divergentes; 2 hooks de toasts.
- **Evidencia:** B-4 §3.
- **Riesgo:** medio (unificación cambia UI activa — preservar estética según encargo §8 de esta auditoría; la misión futura la define su propietario).
- **Nota:** ejecutar después de F6c (gateway de mensajería) para no duplicar esfuerzo.
- **Independiente:** parcial.

#### ARCH-MNT-F14 — Dependencias (gráficos, XLSX, @types, sin-uso)
- **Problema:** H-19 — 4 sistemas de gráficos (2 sin uso), 2 XLSX + 2 CSV, 8 @types en runtime, ≥8 deps sin import.
- **Riesgo:** bajo (uninstall + verificación de bundle); el bundle-gate protege.
- **Independiente:** sí. (Rápida: candidato a "misión de un día".)

#### ARCH-MNT-F15 — i18n y rendimiento cliente
- **Problema:** H-20 (27% claves sin consumidor; landing 0%; 30+ strings hardcodeados) + H-21 (101 fetch sin abort; 41 <img>).
- **Riesgo:** bajo; medir impacto real antes (POTENCIAL según B-4).
- **Independiente:** sí.

#### ARCH-MNT-F16 — Invariante D1 (PT001 código muerto) — decisión contable
- **Problema:** la rama de sobrepago del trigger validate_payment_transactions_invariants nunca dispara en INSERT (NEW.amount_cup generado = NULL en trigger BEFORE). Heredado de PTXXX-001.
- **Evidencia:** expediente PTXXX D1 (experimento controlado); defensa real en create_sale_v2.
- **Alcance:** análisis contable (¿debe el INSERT directo poder superar el total? ¿quién inserta payment_transactions fuera de RPC?) + fix (comparación con NEW.amount * NEW.exchange_rate) o retirada explícita de la rama muerta + trigger AFTER alternativo.
- **Riesgo:** alto (reglas contables — exige decisión del propietario y regresión contable específica).
- **Independiente:** sí (pero coordinar con contabilidad/producto).

## Riesgos recientemente cerrados (estado del registro v2.11, 2026-12-12)

| Riesgo | Estado | Nota |
|---|---|---|
| R-07 (PUR-002, dedup de factura) | **VERIFIED** | Aplicada a producción §11g el 2026-12-14 (tanda A2, ledger fila 106, ADNEGOCIO-F5-S11G-PRODUCTION-ROLLOUT-001); FAC-0009 intacto byte a byte |
| R-08 (POS-002, reconciliación de distribuciones de pago) | **SOLVED** | VERIFIED pendiente de la aplicación gobernada §11g (`20261209120000`; requiere CxC `20261201130000` primero; en producción vive la firma /36) |
| R-09 (POS-003, referencia de transferencia) | **SOLVED** | VERIFIED pendiente de la aplicación gobernada §11g (`20261211130000`; junto a CxC y R-08) |
| R-16 (PRO-002, dedup de clientes) | **SOLVED** | VERIFIED pendiente de la aplicación gobernada §11g (`20261212130000`) |
| R-19 (CAT-005, clerk no modifica precios) | **SOLVED** | VERIFIED pendiente de la aplicación gobernada §11g (`20261212200000`) |

Estados tomados del `RISK-REGISTER.md` v2.11 / `risk-register.json` (no modificados por la misión de rebaseline). Solucionados (PR fusionado; aplicación §11g pendiente): **5** — R-07, R-08, R-09, R-16, R-19. Su VERIFIED se materializa con la tanda §11g de F5 y el PR documental de cierre posterior (modelo §4 del registro).

## Orden recomendado (secuencia con dependencias) — actualizado 2026-12-12

```
OLA 1:  F1 ∥ F2 ∥ F3 ∥ D14        (✅ COMPLETADA — aplicada y verificada en producción; ledger filas 101/102/103)
OLA 2:  F4 (✅ CERRADA)  →  F5    (✅ APLICADA Y VERIFICADA — 2026-12-14, 8 operaciones §11g)
OLA 3:  F6a..F6e (paquetes) → F7 → F8   (gateways; PILOT-007..010 completados; objetivos globales F6/F7/F8 abiertos)
OLA 4:  F9 ∥ F10 ∥ F11          (consistencia; F11 coordinado con F5)
OLA 5:  F12 ∥ F14 (rápidas) → F13 → F15 → F16   (mantenibilidad; F16 con producto)
```

**Secuencia posterior priorizada (2026-12-12):**
1. **F5 — Integridad financiera:** ✅ APLICADA Y VERIFICADA (2026-12-14; ADNEGOCIO-F5-S11G-PRODUCTION-ROLLOUT-001). **Siguiente paso arquitectónico:** F6 (gateways).
2. **F6 — Gateways:** continuar por paquetes pequeños (F6a-F6e separados), priorizando los que afectan datos sensibles y escrituras de negocio.
3. **F11 — Contrato de base de datos:** coordinar con F5 cuando exista una dependencia real (misma ventana §11g).
4. **F7 — Servicio de dominio de finanzas:** después de F5 (estado contable al día).
5. **F8 — Normalización de rutas service-role:** por dominio y con autorización verificable.
6. **F9 y F10:** contratos/errores, CSRF y rate-limit, en misiones acotadas.
7. **F12-F16:** mantenibilidad y deuda técnica no prioritaria.

La secuencia admite ajuste si el preflight o la aplicación de F5 descubren una dependencia distinta; cualquier cambio se documenta con justificación concreta (p. ej., el hallazgo §4 del preflight F5 añade la re-sincronización de la aislada como paso obligatorio dentro de F5).

**Próxima misión recomendada: ARCH-FIN-F5 — aplicación gobernada §11g de las 7 migraciones candidatas** (paso receipts = correctiva `20261213120000`; preflight READ-ONLY completado con evidencia en `docs/audits/ADNEGOCIO-ARCH-FIN-F5-001/`; plan ejecutable listo en PRODUCTION-PREFLIGHT.md §7; requiere autorización expresa del propietario y respaldo — FAC-0009 resuelto por diseño el 2026-12-13). F4 está cerrada; OLA 1 completa y verificada.
