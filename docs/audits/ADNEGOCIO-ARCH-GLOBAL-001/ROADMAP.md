# ROADMAP — Hoja de ruta post-auditoría ADNEGOCIO-ARCH-GLOBAL-001 (2026-12-09)

> Misiones pequeñas, ordenadas por prioridad (seguridad → integridad financiera → aislamiento → gateways → consistencia → mantenibilidad). **Ninguna se implementa en esta auditoría.** Agrupadas por dependencias reales. Cada misión es independiente salvo dependencia explícita.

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

#### ARCH-E2E-F4 — Restablecer la fidelidad de la BD aislada (H-04) + reconciliación de la fila 85 del ledger
- **Problema:** E2E difiere de producción en 9 funciones de autorización (familia payroll: has_store_access_as vs can_manage_payroll_as) pese a registro de replay "aplicada" con sha correcto; además la fila 85 del ledger (lote fin f2 20261128153000..153600) no dejó los cuerpos vivos correspondientes.
- **Evidencia:** H-04 + DATABASE-SECURITY §4.1 (drift-prod-e2e-funciones.json, drift-causa-raiz.json, diff create_payroll).
- **Archivos:** scripts/e2e/* (apilador/verificador), manifiesto; potencialmente 0 migraciones (re-aplicación controlada de las existentes).
- **Riesgo:** bajo para producción (solo BD aislada); medio para la confianza del pipeline (es el hallazgo que motiva la misión).
- **Tests obligatorios:** verificador nuevo `verify-e2e-fidelity.mjs` — comparación hash de cuerpos vivos prod↔E2E (o E2E↔stream) como GATE; re-aplicación de 20261114180000/20261116140000/20261105130000 a E2E; corrida E2E completa post-fidelidad.
- **Criterio de aceptación:** 0 funciones con drift no declarado entre E2E y producción (o E2E y stream); gate de fidelidad en CI; corrida E2E 148+ PASS.
- **Dependencias:** ninguna; **bloquea la confianza de todas las misiones siguientes** → ejecutar antes de OLA 3+.
- **Nota:** la causa operativa exacta (apilador del 14-nov) es irreconstruible; la misión corrige el estado y añade el guard, no la historia.

#### ARCH-FIN-F5 — Reconciliación §11g de las 5 migraciones pendientes (fin f2/f5, vales, receipts, CxC)
- **Problema:** 5 migraciones del stream no aplicadas a producción (10 funciones contables de cuerpo + 3 solo-E2E en drift); la más grande (CxC 20261201130000, 133 KB) cambia la firma de create_sale_v2 a /37.
- **Evidencia:** H-13 (METRICS.json migraciones_pendientes; drift-causa-raiz.json; nota de que la fila 85 del ledger puede haber registrado intención sin efecto).
- **Riesgo:** alto (aplicación productiva contable) → exige autorización expresa del propietario, POST-checks de datos (conteos fin_entries/fin_movements), y E2E re-certificada post-estado.
- **Migraciones:** las 5 existentes (sin cambios; orden cronológico; CxC la última por la firma /37).
- **Tests:** POST 9/9 marcas de verificación de datos + retiro de entradas allowlist (patrón PTXXX-001) + re-export surface + E2E completa.
- **Criterio:** ledger al día; surface re-certificado; 0 drift no declarado prod↔stream.
- **Dependencias:** **después de F4** (para confiar en la certificación E2E del estado post-aplicación).

### ── OLA 3 — CONSOLIDACIÓN DE GATEWAYS (dominio por dominio) ──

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

## Orden recomendado (secuencia con dependencias)

```
OLA 1:  F1 ∥ F2 ∥ F3            (seguridad P1 — inmediato)
OLA 2:  F4  →  F5               (fidelidad E2E → reconciliación §11g)
OLA 3:  F6a..F6e (paquetes) → F7 → F8   (gateways; F6a/F6b pueden adelantarse a OLA 2 si se desea)
OLA 4:  F9 ∥ F10 ∥ F11          (consistencia; F11 coordinado con F5)
OLA 5:  F12 ∥ F14 (rápidas) → F13 → F15 → F16   (mantenibilidad; F16 con producto)
```

**Próxima misión recomendada: ARCH-E2E-F4 (fidelidad E2E — H-04, único P1 activo)** — OLA 1 (F1, F2, F3 y derivados D1-D4) completada y verificada en producción el 2026-12-11; la confianza del pipeline de certificación exige restablecer la fidelidad de la BD aislada antes de las OLA 3+.
