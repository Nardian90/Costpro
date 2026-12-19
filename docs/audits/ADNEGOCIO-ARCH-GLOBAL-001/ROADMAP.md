# ROADMAP — Hoja de ruta maestra post-auditoría ADNEGOCIO-ARCH-GLOBAL-001

**Rebaseline:** 2026-12-16 (misión `ADNEGOCIO-LEDGER-HASH-RECTIFICATION-PRODUCTION-ROADMAP-REBASELINE-001`) · **Documento único de misiones:** este archivo es el roadmap maestro; no existen roadmaps paralelos.
**Base verificada:** `origin/main` `9831b5311` (merge PR #1848; el PR #1854 de esta misión integra main tras ese merge — base original del trabajo: `a7b13d04c`, merge PR #1851) · producción `wthkddeleylijmonclxg` consultada READ-ONLY (Management API §11g) el 2026-12-15/16 · registro de riesgos v2.19 (37 riesgos: 19 VERIFIED · 17 OPEN · 1 ACCEPTED).

---

## 0. Cómo leer este roadmap

**Vocabulario de estados (exclusivo y con evidencia obligatoria):**

| Estado | Significado |
|---|---|
| **COMPLETADA Y VERIFICADA EN PRODUCCIÓN** | Merge en main **Y** aplicación/verificación en la BD productiva (§11g o equivalente) con sondas en vivo |
| **COMPLETADA EN CÓDIGO; PENDIENTE DE PRODUCCIÓN** | PR fusionado a main pero SIN aplicar a producción todavía (aparece como `SIN_APLICAR` en `ledger-sync-check` o efecto ausente en vivo) |
| **PARCIAL** | Parte del objetivo entregado y verificado; parte pendiente (el campo «trabajo restante» es vinculante) |
| **EN CURSO** | Trabajo activo con PR abierto o misión en ejecución |
| **PENDIENTE** | Definida, sin empezar |
| **BLOQUEADA POR DECISIÓN DEL PROPIETARIO** (o por limitación técnica documentada) | No puede avanzar sin una decisión/autorización expresa del propietario o sin resolver la limitación que la bloquea |
| **DEUDA HISTÓRICA ACEPTADA** | Divergencia o vacío preexistente, documentado y aceptado como está |

**Reglas:** (1) nunca confundir «PR fusionado» con «verificado en producción»; (2) nunca confundir `SOLVED` con `VERIFIED`; (3) un piloto no es una migración completa de área; (4) todo estado cita su evidencia verificable (PR/merge, fila del ledger, expediente, worklog o salida de herramienta con fecha).

---

## 1. Resumen ejecutivo

**Verificado en producción:** las 4 misiones de seguridad P1 (OLA 1: F1, F2, F3, D14), la recuperación de fidelidad E2E (F4), el plan financiero F5 completo (8 operaciones §11g, 2026-12-14, riesgos R-07/R-08/R-09/R-16/R-19 → VERIFIED), R-21 LOTE 1 (fila 113), **R-12 M1 (validador documental 3/4 superficies, fila 115, 2026-12-16)** y **R-12 CIERRE COMPLETO (4ª superficie `purchase_orders`, fila 116, 2026-12-16 — R-12 → VERIFIED; DOC-001 CUMPLE 10/10)** y **R-17 CIERRE PRODUCTIVO (baja lógica de terceros, fila 117, 2026-12-16 — R-17 → VERIFIED; fidelidad FULL 7/7 con 0 divergencias)**. El mecanismo de rectificación de hashes del ledger está **aplicado en producción** (migración `20261215120000`, fila 114, 2026-12-15) y las filas 22 y 25 están **rectificadas y reconciliadas** (`MATCH_RECONCILED`).

**Completado en código, pendiente de producción:** NINGUNO — el último stream-ahead (R-17, PR #1862: `reset_store_data` + `prevent_hard_delete_party`) fue **aplicado y verificado en producción §11g el 2026-12-16** (migración `20261216120000`, ledger fila 117, sha256 `d848e4be…`; misión ADNEGOCIO-R17-PRODUCTION-ROLLOUT-CLOSURE-001) — producción == stream en TODO el catálogo de funciones (fidelidad FULL 7/7, 688 idénticas + 5 declaradas `e2e_*`, 0 divergencias).

**Bloqueada con limitación técnica documentada:** la rectificación de la **fila 104** — el hash almacenado real tiene **65 caracteres** (la transcripción errónea insertó un carácter, no solo sustituyó), lo que contradice el CHECK `^[0-9a-f]{64}$` del registro de rectificaciones; el INSERT transaccional fue rechazado limpiamente (sin escrituras parciales) y la autorización `RECTAUTH-20261215-104-1` queda sin usar. Requiere una migración futura (ampliar el CHECK al valor real) + autorización §11g.

**Merged a mitad de ventana:** el PR #1848 (landing cinematográfica, misión independiente) se fusionó a `main` (`9831b5311`, 2026-12-15 17:10 UTC, 6/6 checks SUCCESS sobre el merge, 0 migraciones) mientras corrían los checks del PR documental de esta misión — integrado sin conflictos y reclasificado en el panel.

**Parciales:** R-21 (LOTE 2/BATCH 2 aplicado en producción §11g y verificado en vivo 2026-12-18 — barrera en `get_global_max_operation_date` con semántica NULL→is_admin por doctrinas ratificadas (ledger fila 118, POST 20/20, fidelidad 7/7, allowlist 117→116), misión ADNEGOCIO-R21-BATCH2-REMEDIATION-CLOSURE-001; + 6 escritores §6 fila 3 + predicados con actor explícito + 3 baseline-only tras R-28), R-33 (mapa canónico de «pagado»: decisión A/B).

**Deuda histórica aceptada:** filas 73/100 del ledger (variantes productivas legítimas), 7 FICHERO_DESCONOCIDO, y el resto de riesgos OPEN del registro (15: 12 AUTO · 2 HUMAN · 1 HYBRID) gobernados por el ciclo diario.

---

## 2. Panel de estado maestro

| Área | Misión | Estado actual | Evidencia | Trabajo restante | Prioridad |
|---|---|---|---|---|---|
| Seguridad P1 | ARCH-SEC-F1 — BOLA cross-store en 2 rutas API | **COMPLETADA Y VERIFICADA EN PRODUCCIÓN** | PR #1816 merge `cfe4e3db5` (2026-12-11); E2E de denegación 403 | — | — |
| Seguridad P1 | ARCH-SEC-F2 — lectura cross-store idempotency_registry | **COMPLETADA Y VERIFICADA EN PRODUCCIÓN** | Migración `20261210120000`, ledger fila 102; anon→42501 re-verificado en el cierre | — | — |
| Seguridad P1 | ARCH-SEC-F3 — limpieza audit_events | **COMPLETADA Y VERIFICADA EN PRODUCCIÓN** | Migración `20261210130000`, fila 101; PR #1813 `b778170d6`; RLS+anon 42501 re-verificados | — | — |
| Seguridad P1 | ARCH-SEC-D14 — rutas alternativas D1-D4 (Servicios Recibidos) | **COMPLETADA Y VERIFICADA EN PRODUCCIÓN** | Migración `20261211120000`, fila 103; PR #1817 `4d58e55e97`; 11 superficies certificadas en vivo | — | — |
| Fidelidad E2E | ARCH-E2E-F4 — fidelidad BD aislada (H-04) | **COMPLETADA Y VERIFICADA EN PRODUCCIÓN** | PR #1821 `d73a8efb4`; FULL 7/7 en su cierre (682 idénticas) | — | — |
| Finanzas | ARCH-FIN-F5 — 8 operaciones §11g (vales/CxC/receipts/R-08/R-09/R-16/R-19) | **COMPLETADA Y VERIFICADA EN PRODUCCIÓN** | §11g 2026-12-14; ledger filas 104, 106-112; backfill CxC 1.072/1.072; R-07/08/09/16/19 VERIFIED; FAC-0009 intacto | — | — |
| Seguridad | R-21 (SEC-002) LOTE 1 — primitiva de autoría en 2 RPC | **COMPLETADA Y VERIFICADA EN PRODUCCIÓN** (LOTE 1) | §11g 2026-12-14; fila 113; POST 17/17 con autorización en vivo; allowlist 119→117 | LOTE 2 aplicado en producción §11g y verificado en vivo 2026-12-18 (ledger fila 118; POST 20/20 en vivo; fidelidad 7/7; allowlist 117→116); 6 escritores §6 fila 3; ~8 predicados actor explícito; 3 baseline-only tras R-28 (R-21 sigue OPEN) | P2 |
| Documentos | R-12 (DOC-001) — validador cubre received_services / issue_slips / cash_flow_documents / **purchase_orders** (M1 + cierre residual) | **CERRADA COMPLETA — VERIFICADA EN PRODUCCIÓN (R-12 → VERIFIED)** | M1: §11g 2026-12-16 13:02 UTC, fila 115 (POST 19/19). Cierre: §11g 2026-12-16 16:47 UTC, **fila 116** (sha256 `7ae3fee9…`; PRE 15/15 · POST 12/12 con rechazo en vivo `sent→draft`; batería 49/49 + M1 32/32; DOC-001 CUMPLE 10/10; expediente §8 + `audit-evidence/r12-po-rollout-20261216/`) | — (sonda R-12 verde 10/10) | — |
| Reportes | R-33 — mapa canónico de las 3 definiciones de «pagado» | **PARCIAL** | Expediente 2026-12-14 (censo medido); sonda R-33 con 5 señales validadas ± | Decisión del propietario A (consolidar) / B (batería de paridad) | P2 |
| Ledger | Mecanismo de rectificación append-only (`20261215120000`) | **COMPLETADA Y VERIFICADA EN PRODUCCIÓN** | §11g 2026-12-15, fila 114 (sha256 `161cb0bd…` == archivo de main); verificación de catálogo 15/15 (2 tablas RLS deny-all, 4 triggers, 5 índices, 4 CHECKs) — 2026-12-16 | — | — |
| Ledger | Rectificación de hashes filas 22 y 25 | **COMPLETADA Y VERIFICADA EN PRODUCCIÓN** | INSERT §11g 2026-12-15 14:06 UTC; `ledger-sync-check` 2026-12-16: **MATCH_RECONCILED ×2** (94 MATCH · 2 MATCH_RECONCILED) | — | — |
| Ledger | Rectificación de hash fila 104 | **BLOQUEADA POR LIMITACIÓN TÉCNICA DEL MECANISMO** | Autorización `RECTAUTH-20261215-104-1` creada y sin usar; INSERT transaccional RECHAZADO por CHECK `rectifications_sha256_format` (`^[0-9a-f]{64}$`): el hash almacenado real mide **65 caracteres** (error de transcripción con carácter INSERTADO — prefijo 16 hex correcto, cola desviada); rollback limpio verificado (2 rectificaciones, 0 usos de la autorización, fila intacta) | Migración futura que admita el valor real (ampliar el CHECK, p. ej. `^[0-9a-f]{64,}$` acotado) + re-batería + nueva autorización §11g | P2 |
| Ledger | Filas 73 y 100 del ledger | **DEUDA HISTÓRICA ACEPTADA** (divergencias legítimas, NO rectificables por diseño) | Expediente `ADNEGOCIO-LEDGER-HASH-RECONCILIATION-001` §1.5; `HASH_MISMATCH` permanente y documentado en `ledger-sync-check` | Gobernanza documental opcional (decisión separada del propietario) | — |
| Ledger | 7 FICHERO_DESCONOCIDO | **DEUDA HISTÓRICA ACEPTADA** | CP-MASTER-001-G*/log-unif; clasificación byte a byte conservada en `ledger-sync-check` | — | — |
| Gateways | PILOT-007 (bulk precios) / PILOT-008 / PILOT-009 / PILOT-010 | **COMPLETADAS Y VERIFICADAS EN PRODUCCIÓN** | PRs #1798/#1801, #1802/#1803, #1808/#1809, #1810; migración `20261209000000` fila 97 §11g; línea base UI-Supabase 438→293 | — | — |
| Gateways | ARCH-GW-F6 — retirar las 39 escrituras directas UI→tabla (F6a-F6e) | **PARCIAL — F6a, F6b y F6c COMPLETADAS EN CÓDIGO (2026-12-18/19)** | M5/ADNEGOCIO-GW-F6A-001 (PR #1876): puerta `/api/store-config/*` (plan/impuestos/claves IA) + SettingsView 100% migrada + orchestrator por RPC certificado; gate UI-Supabase 293→283; hallazgo: 3 writes históricos de los que 2 estaban ROTOS en producción (enum plan divergente + RLS `has_store_role_as` sin EXECUTE + columnas ai_api_keys inexistentes). M6/ADNEGOCIO-GW-F6B-001 (PR #1879, merge `bb209a272a`, CI post-merge 6/6): últimas 3 escrituras directas de Catálogo migradas a las puertas de visibilidad PILOT-002 (la MISMA puerta que InventoryView/CatalogView — sin canales nuevos); SalesCatalogView sale completa del perímetro del gate; auditoría server-side también desde POS/Catálogo-vitrina (antes no auditaba); allowlist 352→348. M7/ADNEGOCIO-GW-F6C-001 (PR #1882, merge `a81a66ba1`, CI post-merge 6/6): paquete Mensajería — 3 escrituras migradas (read_receipt WA/TG + upsert whatsapp_configs) a las puertas del dominio ya existentes (PATCH y GET contact_id = acciones nuevas en las puertas de conversaciones; GET/PUT config ya existía); las 12 vistas de mensajería quedan SIN acceso Supabase (allowlist 348→334); reparaciones certificadas: ruta GET whatsapp/conversations ROTA por cliente anon (H-08), 5 vistas WhatsApp sin Authorization (401 silencioso desde SEC-024), session_data (creds Baileys) ya no viaja al cliente, config auditable server-side; además repara el flake horario del test de transferencias (isoDay UTC→Habana, autoridad del sistema) | F6d Caja · F6e pick3 (decisión producto) · F6a-2 (user-service.ts:92/125); 2 decisiones del propietario (EXECUTE save_ai_api_key y has_store_role_as — §4.3.9/§4.3.10) | P2 |
| Gateways | ARCH-GW-F7 — servicio de dominio finanzas | **PENDIENTE** | DOMAIN-MATRIX #4; dependencia F5 ✓ (estado contable al día) | MVP: /api/cash-report a servicio + desmontar CashReportView | P3 |
| Gateways | ARCH-GW-F8 — normalizar 67 rutas service-role | **PENDIENTE** | B-2 §6 (H-06) | Por dominio (stores, commissions, product-cost-sheets, fin config) | P3 |
| Contratos | ARCH-CTR-F9 — validación y errores uniformes | **PENDIENTE** | H-11 (B-2 §3/§5) | Helper central parse+error-map, gradual por dominio | P3 |
| Contratos | ARCH-CTR-F10 — CSRF y rate-limit en 62+29 rutas | **PENDIENTE** | B-2 §7 (H-10) | `withSecurity` en todas las escrituras | **P2** (seguridad) |
| BD | ARCH-BD-F11 — higiene del contrato BD | **PENDIENTE** | H-15/H-14/H-07; DATABASE-SECURITY §4.2/§5 | 1-2 migraciones + decisiones de producto (cancel_transfer /2 vs /3) | P2 |
| Mantenibilidad | ARCH-MNT-F12 — código muerto frontend | **PENDIENTE** (deuda medida) | B-4 §4: 59 archivos ≈10.052 líneas huérfanas; 14 shadcn sin uso | 3 lotes con re-verificación por borrado | P3 |
| Mantenibilidad | ARCH-MNT-F13 — duplicación estructural | **PENDIENTE** | B-4 §3: espejo WhatsApp/Telegram 5.180 líneas | Después de F6c | P3 |
| Mantenibilidad | ARCH-MNT-F14 — dependencias sin uso | **PENDIENTE** (candidata «misión de un día») | H-19: 4 sistemas de gráficos (2 sin uso), 2 XLSX+2 CSV, 8 @types runtime | Uninstall + bundle-gate | P3 |
| Mantenibilidad | ARCH-MNT-F15 — i18n y rendimiento cliente | **PENDIENTE** (POTENCIAL — medir antes) | H-20 (27% claves sin consumidor; 30+ strings hardcodeados) + H-21 (101 fetch sin abort) | Medir impacto real antes de tocar | P4 |
| Mantenibilidad | ARCH-MNT-F16 — invariante D1 (PT001 rama muerta) | **BLOQUEADA POR DECISIÓN DEL PROPIETARIO** | Expediente PTXXX D1; reglas contables | Análisis contable + decisión de producto | P3 |
| Responsive & UX | Diagnóstico inicial | **COMPLETADA** | PR #1831 `1a3c9c850` (2026-12-13) | — | — |
| Responsive & UX | POS tablet 768–1023 (#1834) | **COMPLETADA** (merge `552a36c92`) | Tiles 138px→219px; precios cortados 12/12→0/12; grids consistente 3↔1→2/2 @768 | — | — |
| Responsive & UX | Costeo Dinámico (#1841 + cierre #1842) | **COMPLETADA** (merge `e2564b247`) | Jerarquía de columnas: decisión (margen/precio) siempre visible sin scroll @360–1366 | — | — |
| Responsive & UX | Estructura de Costo (#1846 + cierre #1847) | **COMPLETADA** (merge `4c4170f98`) | Columna Producto sticky; overflow de filtros 64px→0 @360; contenido 1218→865-905px móvil/tablet | — | — |
| Responsive & UX | Fichas de Costo — nav principal (#1849 + cierre #1850) | **COMPLETADA** (merge `502324879`) | 7/7 controles principales visibles a 360–1920px (antes parcialmente ocultos) | — | — |
| Responsive & UX | Fichas de Costo — tabs internas (#1852 + cierre #1853) | **COMPLETADA** (merge `c6005e551`) | «Anexos» 379/341/301px oculta→**0px** @360/390/430; @768 139px clipeados→**0 (wrap 2 filas)**; 32/32 mediciones sin overflowX ni scrollY | — | — |
| Landing | ADNEGOCIO-LANDING-CINEMATIC-EXPERIENCE-001 | **COMPLETADA EN CÓDIGO** (PR #1848 fusionado a main) | Merge `9831b5311` (2026-12-15 17:10 UTC); 6/6 checks SUCCESS sobre el merge (TypeCheck+Lint+Unit+Build, TS Security, UI Supabase Gate, Security Audit, Allowlist, Unit & Integration); +1.967/−1 en 89 archivos; **0 migraciones** (solo UI/docs/e2e scripts) | Su cierre documental pertenece a su propia misión | ajena |
| Riesgos | Ciclo diario de riesgos (RISK-OPERATING-MODEL, cron 555207) | **EN CURSO** (permanente) | Registro v2.19: 19 VERIFIED · 17 OPEN (14 AUTO · 2 HUMAN: R-13, R-28 · 1 HYBRID: R-35) · 1 ACCEPTED; `risk-scan --strict` 18/18 ok (2026-12-16) | Continuidad del ciclo; decisiones humanas R-13/R-28/R-35 | continuo |

---

## 3. Detalle por líneas

### 3.1 OLA 1 — Seguridad P1: CERRADA Y VERIFICADA EN PRODUCCIÓN
Las cuatro misiones (F1, F2, F3, D14) se aplicaron y verificaron entre el 2026-12-10 y el 2026-12-11 (ledger filas 101, 102, 103; merges #1813/#1816/#1817). Criterios de aceptación E2E cumplidos (403/42501 cross-store verificados en runtime). **Sin trabajo restante.**

### 3.2 OLA 2 — Fidelidad e integridad financiera: CERRADA Y VERIFICADA EN PRODUCCIÓN
- **F4** (PR #1821): fidelidad estructural restaurada y certificada; gate `verify-e2e-fidelity.mjs` añadido. La fidelidad FULL está en 7/7 (2026-12-16, tras aplicar R-12 M1 — ver 3.9).
- **F5** (§11g 2026-12-14): las 8 operaciones A1→C2 aplicadas con PRE/POST fail-closed, respaldo con prueba de restauración real, backfill CxC 1.072/1.072 reconciliado, firma `create_sale_v2` /37 única con ambos guards, FAC-0009 intacto byte a byte, R-07/R-08/R-09/R-16/R-19 → VERIFIED. Expediente: `docs/audits/ADNEGOCIO-ARCH-FIN-F5-001/` (§11 de PRODUCTION-PREFLIGHT + RUNBOOK §6).

### 3.3 Rectificación del ledger de migraciones — línea de esta misión (PARCIAL: 104 bloqueada)
**Contexto:** la incidencia de la fila 104 (sha256 mal transcrito en el INSERT manual de F5-A1) quedó documentada en `ADNEGOCIO-R21-LOT1-PRODUCTION-ROLLOUT-001`; el mecanismo append-only de rectificación se diseñó y fusionó en `ADNEGOCIO-LEDGER-HASH-RECONCILIATION-001` (PR #1845, 2026-12-15); su aplicación productiva y las rectificaciones 22/25/104 fueron autorizadas expresamente por el propietario en la misión `ADNEGOCIO-LEDGER-HASH-RECTIFICATION-PRODUCTION-ROADMAP-REBASELINE-001`.

**Ejecución (2 sesiones, canal §11g Management API):**
1. **DDL aplicado:** `20261215120000` en UNA llamada transaccional (2026-12-15 14:00:22 UTC); fila 114 del ledger con sha256 computado programáticamente == archivo de main (`161cb0bd…`); verificación independiente de catálogo 15/15 (2026-12-16: 2 tablas RLS deny-all sin políticas, 4 triggers vivos, 5 índices únicos/auxiliares, 4 CHECKs).
2. **Autorizaciones:** 3 INSERTs con la frase literal del propietario (una por fila, refs `RECTAUTH-20261215-22-1` / `-25-1` / `-104-1`), acotadas a fila+versión+hash original exactos.
3. **Rectificaciones 22 y 25 APLICADAS** (2026-12-15 14:06 UTC): error de transcripción de UN carácter (fila 22 posición 53 `5ef519→5ef719`; fila 25 posición 41 `…ccd15b42…→…ccd15c42…`), archivos inmutables desde 2026-11-13 (commit único `8ea1254f7`). `ledger-sync-check` (2026-12-16): **MATCH_RECONCILED ×2**.
4. **Rectificación 104 BLOQUEADA:** el hash almacenado real tiene **65 caracteres** (la transcripción insertó un carácter además de desviar la cola — hallazgo del propio intento de aplicación: PostgreSQL rechazó el INSERT por `rectifications_sha256_format CHECK ^[0-9a-f]{64}$`). El trigger I4 exige `stored_sha256 == valor real almacenado` y el CHECK exige 64 hex exactos: contradicción insoluble con el DDL actual. El INSERT falló de forma transaccional (rollback limpio verificado: 2 rectificaciones, autorización sin usar, fila 104 intacta). La autorización `RECTAUTH-20261215-104-1` queda **sin usar** (un solo uso, no consumido). **Límite de evidencia preservado:** el hash de los bytes ejecutados históricamente no es demostrable criptográficamente desde el ledger; la rectificación pretendía corregir la referencia documental por convergencia de evidencia, no reconstruir bytes históricos.
5. **Backups:** volcado lógico completo fresco pre-rect104 (13.121.153 bytes, sha256 `dd6bee35…`) + restauración REAL en instancia aislada local PG 17.12 con 13/13 conteos idénticos + par FAC-0009 intacto (md5 de fila completa) + hash de integridad del ledger idéntico + copia cifrada al propietario (`download/costpro-prod-backup-20261216-pre-rect104.zip`, sha256 `227cf057…`); además permanece el volcado pre-mecanismo del 2026-12-15 (sha256 verificado `6b807011…`).
6. **Estado del gate:** `ledger-sync-check` = FALLO fail-closed con **10 bloqueantes**: 7 FICHERO_DESCONOCIDO (históricos) + 3 HASH_MISMATCH (73/100 legítimas + 104 bloqueada). RECONCILIATION_INVALID: 0.

**Trabajo restante de esta línea:** migración futura que amplíe el CHECK `rectifications_sha256_format` para admitir el valor real de 65 chars (p. ej. `^[0-9a-f]{64,128}$`), re-ejecutar la batería aislada, actualizar el contrato estático y PR + §11g con autorización del propietario; después, insertar la rectificación consumiendo la autorización existente (o una nueva si el propietario prefiere re-expresarla). Expediente: `docs/audits/ADNEGOCIO-LEDGER-HASH-RECONCILIATION-001/` §8-§9.

### 3.4 OLA 3 — Gateways: PARCIAL
Los 4 pilotos (007-010) completados y verificados. **F6a (M5) COMPLETADO EN CÓDIGO (2026-12-18)**: puerta `/api/store-config/*` con Zod + autorización server-side + auditoría; SettingsView sin ningún acceso directo; línea base del gate UI-Supabase **293→283** (bajó de 438). **F6b (M6) COMPLETADO EN CÓDIGO (2026-12-19; PR #1879, merge `bb209a272a`, CI post-merge 6/6 SUCCESS)**: las 3 últimas escrituras directas del paquete Catálogo (SalesCatalogView + StoreCatalogView ×2) migradas a las puertas de visibilidad PILOT-002 ya existentes — misma puerta que InventoryView/CatalogView, sin canales nuevos; SalesCatalogView sale completo del perímetro del gate (allowlist 352→348); la auditoría de `visible_en_tienda` ahora es server-side también desde POS y vitrina. **F6c (M7) COMPLETADO EN CÓDIGO (2026-12-19; PR #1882, merge `a81a66ba1`, CI post-merge 6/6 SUCCESS)**: paquete Mensajería — las 3 escrituras del paquete (read_receipt WhatsApp + Telegram, upsert whatsapp_configs) migradas a las puertas existentes del dominio (`/api/{whatsapp,telegram}/conversations` y `/api/whatsapp/config`); las 12 vistas espejo quedan clasificadas y SIN ningún acceso Supabase (allowlist 348→334); la puerta repara 3 roturas certificadas: GET whatsapp/conversations roto por cliente anon (H-08), 5 vistas WhatsApp llamando a sus puertas sin Authorization (401 silencioso) y session_data (creds del bot) viajando al cliente. Siguientes abiertos: F6d-F6e (28 escrituras restantes), F7 (servicio finanzas) y F8 (67 rutas). F6e (pick3, 19 escrituras) exige primero decisión de producto. Hallazgos F6a que el propietario debe conocer: los writes históricos de impuestos y claves IA **nunca funcionaron en producción** (ver §4.3.9/§4.3.10); la puerta los repara con autorización explícita server-side.

### 3.5 OLA 4 — Consistencia y contratos: PENDIENTE
F9 (contratos/errores), F10 (CSRF + rate-limit en 62+29 rutas — la de mayor valor de seguridad de la ola) y F11 (higiene BD: 3 funciones deprecated vivas, drift ×3, grants del ajustador). F11 conviene coordinarla con una ventana §11g.

### 3.6 OLA 5 — Mantenibilidad: PENDIENTE / BLOQUEADA
F12 (deuda medida: 59 huérfanos), F13 (después de F6c), F14 (dependencias — rápida), F15 (POTENCIAL: medir antes), F16 (BLOQUEADA: exige análisis y decisión contable).

### 3.7 Línea Responsive & UX (independiente) — 5 pilotos CERRADOS, pendientes medidos
**Completados:** diagnóstico #1831 · POS tablet #1834 · Costeo Dinámico #1841 · Estructura de Costo #1846 · Fichas de Costo nav #1849 · Fichas de Costo tabs #1852 (cada uno con PR funcional + PR documental, merge commit y verificación de main; métricas BEFORE/AFTER reproducibles en los worklogs y evidencia bajo `audit-evidence/responsive-*-2026121*`).

**Pendientes medidos (candidatos futuros, del diagnóstico y de la deuda de cada piloto):**
1. Tabla editable del Experto (`CostSheetFlatTable.tsx`) — misión dedicada (colgroup/resize/selección/teclado).
2. Tabla de Vista Asistida (`CostSheetInteractiveTable.tsx`).
3. IPV (imputación de pagos) — del diagnóstico original.
4. Recibos térmicos y posventa (after-sales) — del diagnóstico original.
5. Configuración — del diagnóstico original.
6. Finanzas con datos contables — del diagnóstico original.
7. Storefront público — del diagnóstico original.
8. AI chat — del diagnóstico original.
9. Verificación en dispositivos físicos (los barridos son emulados: 360–1920px + paisaje).
10. Sticky inerte del rail móvil (`CostSheetView.tsx`, contenedor corto) — deuda técnica medida del piloto de tabs.

### 3.8 Registro de riesgos y ciclo diario
Estado v2.25 (2026-12-16): **21 VERIFIED · 15 OPEN · 0 SOLVED · 1 ACCEPTED** (cambios: **R-17 → VERIFIED** con la aplicación productiva §11g de la migración `20261216120000` — ledger fila 117, sha256 `d848e4be…`; PRE 17/17 · POST 15/15 con rechazo en vivo `ERR_PARTY_HARD_DELETE_BLOCKED`; respaldo con restauración REAL 18/18 + DOWN drill; surface re-certificado 238 funciones y excepción `reset_store_data/3` retirada de ci-gate-allowlist.json — misión ADNEGOCIO-R17-PRODUCTION-ROLLOUT-CLOSURE-001). OPEN por clase: 12 AUTO (el ciclo diario los ataca por FIFO), 2 HUMAN (R-13, R-28), 1 HYBRID (R-35). Riesgos OPEN relevantes para el roadmap: R-21 (LOTE 1 ✓, LOTE 2 pendiente), R-33 (decisión A/B), R-23/R-30/R-32/R-34 (señales del escáner). `risk-scan`: schema+consistencia OK, sondas R-12 y R-17 VERDES con 6 señales preexistentes (R-23/R-30/R-32/R-34/R-35/R-36).

### 3.9 Fidelidad E2E — estado actual
`verify-e2e-fidelity.mjs --mode=full` (2026-12-16, post-aplicación de R-17): **688 idénticas + 5 declaradas `e2e_*` — 0 DIVERGENCIAS** (las divergencias `reset_store_data` + `prevent_hard_delete_party` DESAPARECIERON con la aplicación §11g de `20261216120000`, fila 117; producción == stream en todo el catálogo). Historia: 674+12 (F4) → 682 (F5) → 684+8 (R-21 L1) → 686+5+1 divergencia R-12 (rect. ledger) → 687+5 y 0 divergencias (R-12 M1) → 685+5 con 3 divergencias (R-17 stream-ahead + R-12 PO pre-aplicación) → 686+5 con solo R-17 (cierre R-12 PO) → **688+5 y 0 divergencias** (cierre productivo R-17).

---

## 4. Deudas y decisiones

### 4.1 Deuda técnica confirmada (medida)
- 39 escrituras directas UI→tabla (F6, en 6 paquetes; la de `profiles.plan` contenida por trigger SEC-005).
- 67 rutas service-role artesanales + 18 createClient inline + 6 singleton anon (F8).
- 62 escrituras sin CSRF + 29 sin rate-limit (F10).
- 59 archivos huérfanos ≈10.052 líneas; 14 shadcn sin uso; 3 backups versionados (F12).
- 3 funciones deprecated vivas; drift LIVE-vs-stream ×3; grants UPDATE latentes del ajustador (F11).
- Sticky inerte del rail móvil de Fichas de Costo (`CostSheetView.tsx`) — medido en el piloto de tabs.
- TypeCheck/Build local del sandbox con OOM documentado (cubiertos por CI obligatorio en cada PR).

### 4.2 Dependencias técnicas
- F13 → después de F6c. F7 → después de F5 ✓. F11 → ventana §11g. R-12 **CERRADA COMPLETA** ✓ (M1 fila 115 13:02 UTC + cierre `purchase_orders` fila 116 16:47 UTC, 2026-12-16; fidelidad de la superficie restaurada; sonda R-12 verde 10/10). Fila 104 → requiere la migración de ampliación del CHECK antes de poder insertar la rectificación. R-17 → **CERRADA PRODUCTIVA** ✓ (fila 117, 19:17:55 UTC, 2026-12-16; última divergencia de fidelidad viva ELIMINADA — fidelidad FULL 7/7 con 0 divergencias).

### 4.3 Decisiones del propietario pendientes (solo producto/reglas/riesgo irreversible)
1. **R-12 `purchase_orders`: RESUELTA (2026-12-16)** — la política resultó documentada e inequívoca (unión exacta de los guards vivos de PUR-001); aplicada y verificada en producción (fila 116; R-12 → VERIFIED; DOC-001 CUMPLE 10/10).
2. **R-33:** opción A (consolidación canónica `document_paid_state`) vs B (batería de paridad).
3. **R-21 §6 fila 3:** 6 escritores en superficies FIN/INV/PUR certificadas + LOTE 2 tras R-28.
4. **F6e:** ¿se mantiene el módulo lotería pick3? (eliminación vs gateway).
5. **F16:** decisión contable sobre la rama de sobrepago (D1/PTXXX).
6. **Fila 104:** autorizar la migración de ampliación del CHECK + rectificación (la autorización previa quedó sin usar).
7. **Filas 73/100:** gobernanza documental opcional (divergencias legítimas; NO rectificar).
8. **F11:** ¿`cancel_transfer` /2 o /3? (drift con decisión de producto).
9. **ACL claves IA (nueva, F6a 2026-12-18):** `save_ai_api_key/3` es ININVOCABLE desde la app (W9-F06 revocó EXECUTE a authenticated; el guard `auth.uid()` rechaza a service_role) y `pgp_sym_encrypt` no es llamable por PostgREST → la puerta devuelve 503 estable. Restaurar EXECUTE a authenticated (1 línea + §11g) o aprobar wrapper RPC; con cualquiera, el alta funciona sin cambios de código.
10. **RLS-UPDATE de tax_configurations / store_exchange_rates roto para authenticated (nueva, F6a 2026-12-18):** las políticas referencian `has_store_role_as` sin EXECUTE para authenticated (revocada por W9-F06); TODO update autenticado falla 42501 a la hora de plan (verificado en vivo, incluso admins). Restaurar EXECUTE o refactorizar las políticas; mientras tanto la puerta F6a mantiene la autorización server-side documentada.

### 4.4 Deuda histórica aceptada
- 7 FICHERO_DESCONOCIDO del ledger (CP-MASTER-001-G*/log-unif) — clasificación conservada byte a byte.
- Filas 73/100 del ledger — hash honesto de bytes aplicados distintos del archivo actual del repo.
- `NEXT_PUBLIC_USE_V2_*` residuales mantenidos por decisión del propietario.
- Eventos de prueba de infraestructura (sin impacto productivo) gobernados por sus propias tareas.

---

## 5. Métricas — disciplina

Las cifras de la auditoría original (2026-12-09, `METRICS.json`) conservan su fecha y método: **no se re-miden ni se promedian con datos nuevos**. Solo se registran mediciones nuevas, fechadas y comparables:
- UI-Supabase: 438 → **293** (pilotos 007-010, 2026-12-12).
- Fidelidad FULL: 674+12 declaradas (F4) → 682 (F5) → 684+8 (R-21 L1) → 686+5+1 divergencia R-12 (rect. ledger, 2026-12-16 am) → **687 idénticas + 5 declaradas + 0 divergencias** (R-12 M1, 2026-12-16).
- Control de hashes del ledger: antes invisible → 94 MATCH · 2 MATCH_RECONCILED · 3 HASH_MISMATCH · 0 RECONCILIATION_INVALID (rect. ledger 2026-12-16 am) → **95 MATCH · 2 MATCH_RECONCILED · 3 HASH_MISMATCH · 0 RECONCILIATION_INVALID** (R-12 M1, fila 115 con hash correcto, 2026-12-16).
- Bloqueantes del `ledger-sync-check`: 12 → **10** (tras rectificar 22/25; la 104 quedará en 9 cuando su limitación se resuelva).
**No existe ni se inventa un porcentaje global de progreso.** `METRICS.json` solo recibe bloques fechados con método y evidencia (el de esta misión: `estado_rectificacion_ledger_2026_12_16`).

---

## 6. Próximas 5 misiones priorizadas (criterio: seguridad → impacto → dependencias → tamaño → autonomía)

> Cada misión se detalla con los 10 campos obligatorios. **Ninguna se inicia en este PR** — quedan listas para el siguiente encargo.

### M1 — ADNEGOCIO-R12-M1-CONTROLLED-PRODUCTION-ROLLOUT-001 · Aplicación productiva §11g de R-12 — **EJECUTADA (2026-12-16)**
1. **Objetivo:** aplicar `20261215150000_cp_doc001_transition_validator_coverage.sql` a producción y verificar (restaura fidelidad FULL 7/7; cierra la cobertura documental 3/4 en producción). **CUMPLIDO.**
2. **Alcance:** 1 migración ya fusionada (re-emisión byte-exacta + 3 entradas de mapa + 3 triggers); registro de ledger; sin cambios TS.
3. **Justificación:** era la única divergencia stream-ahead viva; regla CRÍTICA (DOC-001) con cumplimiento PARCIAL en producción.
4. **Resultado:** **APLICADA Y VERIFICADA** — PRE 13/13 · HTTP 201 (13:02:13-13:02:17 UTC) · fila 115 · POST 19/19 (rechazo en vivo `ERR_INVALID_TRANSITION` probe transaccional) · batería 32/32 post · fidelidad 7/7 · MATCH 94→95 · respaldo fresco con restauración real 17/17 + DOWN drill probado · copia cifrada al propietario.
5. **Residual:** decisión `purchase_orders` — **RESUELTO POR LA MISIÓN SIGUIENTE** (M2 rebautizada en su día: ADNEGOCIO-R12-PURCHASE-ORDERS-RESIDUAL-CLOSURE-001, 2026-12-16 16:47 UTC, fila 116; R-12 → VERIFIED).
6. **Detalle:** expediente §7 + `audit-evidence/r12-m1-rollout-20261216/` + `worklog/16122026-r12-m1-production-rollout.md`.

### M1b — ADNEGOCIO-R12-PURCHASE-ORDERS-RESIDUAL-CLOSURE-001 · Cierre productivo del residual `purchase_orders` — **EJECUTADA (2026-12-16)**
1. **Objetivo:** completar R-12 investigando y resolviendo la 4ª superficie (`purchase_orders`) + cerrar documentalmente la trazabilidad de la rectificación del ledger. **CUMPLIDO.**
2. **Diagnóstico:** censo verificado (2 RPC vivos + 1 INSERT + 0 writers TS + bypass VIVO vía RLS `po_upd`); política documentada e inequívoca (PUR-001 + STATE-MACHINES §11 + contrato API + censo §2/§5): mapa = unión exacta de los guards vivos. Sin decisión de negocio que elevar.
3. **Alcance:** 1 migración nueva `20261216160000` (cuerpo M1 byte-exacto + entrada PO + trigger); batería nueva 49/49 + M1 32/32; sonda R-12 extendida; writers.manifest; documentación (expediente §8, catálogo DOC-001/PUR-001, STATE-MACHINES, registro v2.24, ROADMAP, METRICS).
4. **Resultado:** **APLICADA Y VERIFICADA** — PRE 15/15 · HTTP 201 (16:47 UTC) · fila 116 · POST 12/12 (rechazo en vivo `sent→draft`) · divergencia de fidelidad de la superficie DESAPARECIDA · MATCH 95→96 · respaldo con restauración real 18/18 + DOWN drill · **R-12 → VERIFIED; DOC-001 CUMPLE 10/10**. Trazabilidad de la rectificación reconstruida y documentada (mecanismo fila 114 → autorizaciones 22/25/104 → rectificaciones 22/25 aplicadas; 104 bloqueada con autorización sin usar).
5. **Residual:** ninguno propio. Ajenos: aplicación §11g de R-17 (última divergencia de fidelidad viva), fila 104 (M2), R-21 LOTE 2.
6. **Detalle:** expediente §8 + `audit-evidence/r12-po-rollout-20261216/` + `worklog/16122026-r12-po-residual-closure.md`.

### M2 — ADNEGOCIO-LEDGER-RECT104-CHECK-EXTENSION-001 · Ampliación del CHECK para rectificar la fila 104
1. **Objetivo:** permitir la rectificación de la fila 104 ampliando `rectifications_sha256_format` al valor real (65 chars).
2. **Alcance:** 1 migración nueva (ALTER … DROP/ADD CHECK con rango acotado p. ej. `^[0-9a-f]{64,128}$`), actualización del test estático de contrato, re-batería, insert de la rectificación consumiendo (o renovando) la autorización.
3. **Justificación:** completa el objetivo bloqueado de esta misión; la autorización ya existe (sin usar) y la evidencia forense está cerrada.
4. **Impacto:** fila 104 → MATCH_RECONCILED; bloqueantes del ledger-sync-check 10→9.
5. **Dependencias:** ninguna técnica; exige decisión del propietario (autorizar el cambio de constraint — es una protección del mecanismo certificado).
6. **Riesgos:** bajo-medio (relajar un CHECK de formato); mitigación: rango máximo acotado + mantener corrected ^[0-9a-f]{64}$ + batería ampliada con caso 65 chars.
7. **Pruebas:** batería 15/15 + caso nuevo (stored 65 chars aceptado, 129 rechazado), vitest de contrato actualizado, ledger-sync-check antes/después, CI.
8. **Autorización requerida:** §11g para la migración Y para el INSERT de rectificación (o re-expresión de la autorización previa si el propietario lo prefiere).
9. **Tamaño:** pequeño.
10. **Autonomía:** media — la decisión de relajar la protección es del propietario; la implementación es autónoma una vez aprobada.

### M3 — ADNEGOCIO-CTR-F10-001 · CSRF y rate-limit en las 62+29 rutas restantes
1. **Objetivo:** cobertura 100% de escrituras con `withSecurity` (CSRF + rate-limit).
2. **Alcance:** rutas de escritura sin protección (grupos: catalog ×14, material-requests ×6, inventory/stock ×10…); sin migraciones.
3. **Justificación:** deuda de seguridad explícita (H-10) de bajo riesgo de implementación y alto valor de cierre; sin decisiones de producto.
4. **Impacto:** cierre de superficie de ataque; test de rechazo sin Origin malicioso.
5. **Dependencias:** ninguna.
6. **Riesgos:** bajo (verificar consumers sin navegador — no hay evidencia de apps nativas).
7. **Pruebas:** test de rechazo por ruta afectada + suite de regresión + CI.
8. **Autorización:** ninguna §11g (solo código + CI).
9. **Tamaño:** medio (por dominios, en 2-3 PRs).
10. **Autonomía:** alta.

### M4 — ADNEGOCIO-R21-LOT2-001 · R-21 LOTE 2 (completar SEC-002)
1. **Objetivo:** `get_global_max_operation_date` + lecturas baseline-only + predicados con actor explícito (~8).
2. **Alcance:** 1-2 migraciones + ajustes de allowlist; los 6 escritores en superficies certificadas (§6 fila 3) quedan explícitamente EXCLUIDOS hasta decisión del propietario.
3. **Justificación:** R-21 sigue OPEN tras LOTE 1; el bloqueo R-28 es del propietario pero el resto del lote avanza.
4. **Impacto:** cierre progresivo de SEC-002; allowlist a mínimos.
5. **Dependencias:** R-28 (decisión) para la parte baseline-only.
6. **Riesgos:** medio (superficies contables); mitigación: PRE/POST + batería dedicada.
7. **Pruebas:** batería dedicada en aislada + fidelity + allowlist gate + CI.
8. **Autorización:** §11g para la parte productiva.
9. **Tamaño:** medio.
10. **Autonomía:** media (parte del lote depende de R-28).

**Recomendación actualizada (2026-12-19, tras ejecutar M7/F6c): continuar OLA 3 con F6d (paquete Caja)** — mismo criterio de continuidad de la línea de gateways (la prioridad del programa); F6d no exige decisiones del propietario ni §11g. Las decisiones del propietario permanecen abiertas sin reabrirse: M2 (CHECK fila 104), §4.3.9 (EXECUTE save_ai_api_key), §4.3.10 (EXECUTE has_store_role_as); M3 (CSRF/F10) sigue como alternativa autónoma de seguridad; M4 remanente condicionada por R-28.

### M7 — ADNEGOCIO-GW-F6C-001 · Paquete Mensajería de F6 — **EJECUTADA (2026-12-19)**
1. **Objetivo:** consolidar los accesos del dominio Mensajería detrás de sus puertas existentes, migrar los 2 consumidores de read_receipt y el upsert de whatsapp_configs, y clasificar las 12 vistas espejo. **CUMPLIDO.**
2. **Alcance:** paquete Mensajería de F6 (3 escrituras en 3 archivos + clasificación de las 12 vistas espejo); sin migraciones (cumplido: 0). Excluidos por disciplina: F6d/F6e, F6a-2, consolidación estructural del espejo (F13), decisiones de producto pendientes.
3. **Justificación:** continuidad de OLA 3 hacia «una sola puerta de datos por dominio» (recomendación post-M6).
4. **Resultado:** las 3 escrituras migradas a puertas EXISTENTES del dominio (PATCH y GET contact_id como acciones nuevas en las puertas de conversaciones; GET/PUT `/api/whatsapp/config` ya existía) — sin rutas nuevas ni canales paralelos. Las 12 vistas de mensajería quedan SIN ningún acceso Supabase (3 migradas completas + 3 con header Authorization reparado + 4 Telegram ya centralizadas + 2 hubs sin acceso); allowlist 348→334. Reparaciones certificadas con evidencia: (1) ruta `GET /api/whatsapp/conversations` ROTA en producción (cliente anon bajo RLS — H-08; sin consumidores UI, la vista leía directo); (2) 5 vistas WhatsApp llamaban a sus puertas SIN `Authorization` → 401 silencioso desde SEC-024 (el espejo Telegram sí lo enviaba); (3) `session_data` (creds Baileys del bot) viajaba al cliente por `select(*)` — ahora la respuesta usa select explícito de columnas públicas y el PUT (que ya no reescribe la fila completa) queda AUDITADO server-side (`whatsapp_config_updated`). Validación: vitest 23 nuevos + 153 existentes de mensajería OK · E2E aislada messaging-gateway 17/17 (401/400/403/404 cross-store + round-trips con restauración exacta y secreto intacto) · smoke ampliado 191 passed (4 fallos de entorno del sandbox re-verificados PASSED) · net delta 0 · gate UI-Supabase PASSED + allowlist podada · lint 0 errores · tsc/build OOM sandbox (CI del PR autoritativo). **Integración: PR #1882 merge `a81a66ba1` (merge normal) · checks del PR 8/8 SUCCESS · CI post-merge 6/6 SUCCESS.** Incidentes CI resueltos y clasificados: flake horario determinístico de `transfers-gateway-routes.test.ts` (isoDay usaba día UTC mientras la ruta valida día de negocio Habana; ventana 00:00–05:00 UTC; fix de fidelidad del test sin tocar el producto) + gate CP-BRA-001 (encabezado de sección de la plantilla e id espurio en el texto del PR).
5. **Residual:** F6d Caja · F6e pick3 (decisión producto) · F6a-2 · rutas whatsapp de solo lectura aún con cliente anon (metrics/group/invitations, H-08 — documentadas) · duplicación estructural del espejo (F13) · decisiones §4.3.9/§4.3.10.
6. **Detalle:** `worklog/19122026-gw-f6c-mensajeria-001.md` + PR #1882.

### M6 — ADNEGOCIO-GW-F6B-001 · Paquete Catálogo de F6 — **EJECUTADA (2026-12-19)**
1. **Objetivo:** migrar los consumidores restantes de escrituras de Catálogo a las puertas existentes y retirar los accesos paralelos. **CUMPLIDO.**
2. **Alcance:** paquete Catálogo de F6 (3 escrituras directas en 2 archivos); sin migraciones (cumplido: 0). Excluidos por disciplina: F6c/F6d/F6e, F6a-2, decisiones de producto pendientes.
3. **Justificación:** continuidad de OLA 3 hacia «una sola puerta de datos por dominio» (recomendación post-M5).
4. **Resultado:** las 3 escrituras migradas a las puertas de visibilidad PILOT-002 ya existentes (PATCH single + POST bulk — la MISMA puerta que InventoryView/CatalogView; sin rutas nuevas ni canales paralelos); SalesCatalogView sale COMPLETO del perímetro UI-Supabase; StoreCatalogView conserva solo sus 2 lecturas declaradas; auditoría `visible_en_tienda` ahora server-side también desde POS y vitrina (el update directo no auditaba); mejora de integridad: el masivo recarga la verdad del servidor si el lote queda incompleto; producto ajeno → 404 ERR_NOT_FOUND (fin del éxito silencioso del update directo). Validación: vitest afectadas 335 OK (batería nueva 12) · E2E aislada smoke 91/91 + catalog-write-gateway 16/16 · net delta 0 · gate UI-Supabase PASSED + allowlist 352→348 · lint 0 errores · tsc/build OOM sandbox documentado (CI del PR autoritativo). **Integración: PR #1879 merge `bb209a272a` (merge normal) · checks del PR 8/8 SUCCESS · CI post-merge 6/6 SUCCESS** (incluido TypeCheck+Lint+Unit+Build).
5. **Residual:** F6c Mensajería · F6d Caja · F6e pick3 (decisión producto) · F6a-2 · decisiones §4.3.9/§4.3.10.
6. **Detalle:** `worklog/19122026-gw-f6b-catalog-001.md` + PR #1879.

### M5 — ADNEGOCIO-GW-F6A-001 · Gateway Config/Usuarios (abrir OLA 3) — **EJECUTADA (2026-12-18)**
1. **Objetivo:** migrar SettingsView.plan + taxes/ai_keys a rutas `/api/store-config/*` con Zod + auditoría. **CUMPLIDO.**
2. **Alcance:** 1 paquete F6a; sin migraciones (cumplido: 0). Residual documentado: user-service.ts:92/125 (F6a-2).
3. **Justificación:** apertura de OLA 3 hacia «una sola puerta de datos por dominio».
4. **Resultado:** puerta completa (3 rutas, 8 verbos) + SettingsView SIN acceso directo (293→283) + orchestrator IA reparado (RPC certificado get_ai_api_key) + hallazgos: plan enum vivo {free,pro,enterprise} vs UI divergente; claves IA UI ROTA (columnas inexistentes); toggle impuestos ROTO (RLS has_store_role_as sin EXECUTE — §4.3.10). Vitest 24/24 + E2E 24/24 (BD aislada) + smoke 88 + flaky de sandbox re-verificado en main. Alta de claves bloqueada por ACL certificada → 503 estable (§4.3.9).
5. **Residual:** F6b-F6e + F6a-2 + decisiones §4.3.9/§4.3.10.
6. **Detalle:** `worklog/18122026-gw-f6a-store-config-001.md` + `audit-evidence/gw-f6a/` (sandbox del dueño) + PR.

**Recomendación actualizada (2026-12-18, tras ejecutar M5/F6a): continuar OLA 3 con F6b (paquete Catálogo de F6)** — la línea de gateways está abierta y es la prioridad del programa; F6b no exige decisiones del propietario ni §11g. M2 (CHECK fila 104), §4.3.9 (EXECUTE save_ai_api_key) y §4.3.10 (EXECUTE has_store_role_as) siguen esperando decisión del propietario; M3 (CSRF) sigue como alternativa autónoma de seguridad. M4 remanente condicionada por R-28.

---

## 7. Historial de actualizaciones (conservado)

> **Actualización 2026-12-19 (ADNEGOCIO-GW-F6C-001 — M7/F6c, paquete Mensajería):** **F6c COMPLETADO EN CÓDIGO (PR #1882, merge `a81a66ba1`; checks del PR 8/8 y CI post-merge 6/6 SUCCESS)** — consolidación del dominio Mensajería: retiro de las 3 escrituras directas UI→tabla del paquete (update `read_receipt` de WhatsAppConversationsView y TelegramConversationsView + upsert `whatsapp_configs` de WhatsAppConfigView) migradas a las puertas del dominio YA EXISTENTES: PATCH (marcar leídos) y GET `?contact_id` (mensajes del chat, columnas de UI sin `raw`) como acciones nuevas en las puertas de conversaciones existentes `GET/PATCH /api/{whatsapp,telegram}/conversations`, y GET/PUT `/api/whatsapp/config` que ya existía — sin rutas nuevas ni canales paralelos. Las 12 vistas espejo del inventario quedan clasificadas (3 migradas + 3 ya centralizadas con header Authorization reparado + 4 Telegram ya centralizadas + 2 hubs sin acceso) y el dominio UI de mensajería queda SIN ningún acceso Supabase (allowlist 348→334). Reparaciones certificadas con evidencia: (1) la ruta `GET /api/whatsapp/conversations` estaba ROTA en producción (cliente anon bajo RLS → 0 filas — H-08; sin consumidores UI porque la vista leía directo); (2) las 5 vistas WhatsApp llamaban a sus puertas SIN `Authorization` → 401 silencioso desde SEC-024 (el espejo Telegram sí enviaba el header); (3) `session_data` (credenciales de sesión Baileys del bot) viajaba al cliente por `select(*)` — el GET ahora usa select explícito de columnas públicas, el PUT responde solo `id` y NUNCA acepta la columna (antes el upsert directo de la UI reescribía la fila completa y podía pisar la sesión del bot con datos obsoletos). Ganancias de control: canManageStore + Zod + scoping store_id+contact_id en el origen + rate limit + CSRF de origen + 404 ERR_NOT_FOUND para contacto ajeno (fin del éxito silencioso) + auditoría server-side `whatsapp_config_updated` con actor de sesión (el upsert no dejaba rastro). Doctrina de datos intacta (mensajería es dato local de tienda; sin tocar otros dominios). Validación: vitest 23 nuevos (integración de puertas 13 + invariantes de desacoplamiento 10) + 153/153 suites existentes de mensajería · E2E en BD aislada `messaging-gateway` 17/17 (401×6 · 400×3 · 403×3 · 404 cross-store con mensaje ajeno intacto · round-trips reales de read_receipt en ambos canales con restauración exacta · config con secreto sembrado que nunca viaja y queda intacto tras el PUT) · smoke ampliado 191 passed + 4 fallos de entorno del sandbox (navegador headless ausente al inicio) re-ejecutados 4/4 PASSED con el mismo código · guardrail net delta 0 en todas las corridas · gate UI-Supabase PASSED + allowlist podada · lint 0 errores · tsc/build OOM sandbox (CI del PR autoritativo). 0 migraciones, 0 §11g, producción intacta. Evidencia: `worklog/19122026-gw-f6c-mensajeria-001.md` + PR #1882.

> **Actualización 2026-12-19 (ADNEGOCIO-GW-F6B-001 — M6/F6b, paquete Catálogo):** **F6b COMPLETADO EN CÓDIGO (PR #1879, merge `bb209a272a`; checks del PR 8/8 y CI post-merge 6/6 SUCCESS)** — retiro de las 3 últimas escrituras directas UI→tabla `products` del paquete Catálogo: SalesCatalogView (toggle `visible_en_tienda` del POS) y StoreCatalogView (toggle individual de 4 flags + acción masiva) migradas a las puertas de visibilidad PILOT-002 existentes (`PATCH /api/inventory/stock/products/visibility` + `POST .../visibility/bulk`) — la MISMA puerta que ya consumen InventoryView y CatalogView para esos flags, cumpliendo «no crees rutas duplicadas ni otro canal de acceso a los mismos datos». Los 4 flags son datos locales de tienda sobre la fila `products` (doctrina de datos intacta: sin tocar maestro compartido SKU/nombre/imagen). SalesCatalogView queda SIN ningún acceso Supabase (sale del perímetro del gate; allowlist 352→348); StoreCatalogView conserva solo sus 2 lecturas declaradas (productos + slug). Ganancias de control: autorización con membresía (withStoreAccess) + Zod fail-fast + scoping id+tienda en el origen + rate limit + **auditoría server-side con actor de sesión** (el update directo no auditaba) + 404 ERR_NOT_FOUND para producto ajeno. Integridad: el masivo ahora usa el conteo exacto de la puerta y recarga la verdad del servidor si el lote queda incompleto (antes contaba fallos por fila sin re-verificación). Validación: vitest afectadas 335 OK (batería nueva `catalog-f6b-decoupling` 12) · E2E en BD aislada smoke 91/91 (batería completa de visibilidad incluida) + catalog-write-gateway 16/16 · guardrail net delta 0 · gate UI-Supabase PASSED + pruned · lint 0 errores · tsc/build OOM sandbox (CI del PR autoritativo). 0 migraciones, 0 §11g, producción intacta. Evidencia: `worklog/19122026-gw-f6b-catalog-001.md` + PR #1879.

> **Actualización 2026-12-18 (ADNEGOCIO-GW-F6A-001 — M5/F6a, apertura de OLA 3):** **F6a COMPLETADO EN CÓDIGO** — puerta de datos por dominio Configuración (`/api/store-config/subscription-plan` · `/api/store-config/ai-keys` · `/api/store-config/tax-configurations`) con Zod estricto, autorización server-side (withAuth/withStoreAccess/withSecurity + espejos exactos de SEC-005 y de la política RLS de impuestos vía canManageStore) y auditoría server-side por evento. SettingsView queda SIN ningún acceso directo a Supabase (10 puntos retirados; allowlist podada 293→283; el archivo sale del perímetro del gate). **Hallazgos (sonda read-only de esquema vivo):** (1) `profiles.plan` es enum {free,pro,enterprise} y la UI histórica enviaba basico/profesional → cambio de plan fallaba; (2) `ai_api_keys` real no tiene store_id/api_key (tiene user_id/api_key_encrypted) → CRUD IA de la UI ROTO; (3) `user_store_memberships` no tiene is_active (status) → conteo de tiendas siempre 0; (4) **RLS-UPDATE de tax_configurations/store_exchange_rates roto para authenticated desde W9-F06** (políticas referencian `has_store_role_as` sin EXECUTE → 42501 a la hora de plan, incluso admins) → el toggle histórico NUNCA funcionó; (5) `save_ai_api_key/3` ININVOCABLE (ACL certificada) y `pgp_sym_encrypt` no llamable por PostgREST. **Decisiones nuevas del propietario: §4.3.9 y §4.3.10.** Reparaciones: contrato con enum vivo + límites del perfil; toggle por puerta con autorización server-side (excepción documentada con cliente admin); alta de claves vía RPC canónico con 503 estable mientras la ACL lo bloquea; orchestrator IA lee por RPC certificado `get_ai_api_key` (las 3 claves globales vuelven a ser usables). Validación: vitest 24/24 · E2E dedicado 24/24 en aislada (401×8, 400, 403, 404, round-trips reales con restauración exacta, net-zero) · smoke 88 + 2 flaky de sandbox re-verificados PASANDO también en origin/main · guardrail net delta 0 · gate UI-Supabase PASSED + pruned · lint 0 errores · tsc/build local OOM del sandbox (documentado; CI del PR autoritativo). Sin migraciones, sin §11g, sin tocar superficie certificada. Evidencia: `worklog/18122026-gw-f6a-store-config-001.md` + PR.

> **Actualización 2026-12-16 (ADNEGOCIO-R12-PURCHASE-ORDERS-RESIDUAL-CLOSURE-001):** **R-12 CERRADA COMPLETA — 4ª superficie `purchase_orders` APLICADA Y VERIFICADA EN PRODUCCIÓN (R-12 → VERIFIED; DOC-001 CUMPLE 10/10)**. Política documentada e inequívoca (PUR-001 + STATE-MACHINES §11 + contrato API + censo R-12 §2/§5): mapa = unión exacta de los guards vivos (set_purchase_order_status + receive_against_po; sobreseto estricto); la misión del propietario ES la misión independiente de §6 fila 3 con autorización condicionada del rollout — sin decisiones que elevar. Migración `20261216160000` (sha256 `7ae3fee9…`; cuerpo M1 byte-exacto + entrada PO + trigger `trg_validate_po_transition`) aplicada por canal gobernado §11g: **fila 116** (HTTP 201, 16:47 UTC). Cierra además un bypass VIVO (UPDATE directo de status vía RLS `po_upd`, clase R-18/R-19). PRE fail-closed **15/15** · POST **12/12** (rechazo en vivo `ERR_INVALID_TRANSITION: purchase_orders no puede pasar de sent a draft`; cero residuos) · batería aislada **49/49** + M1 **32/32** + vitest 8.062/8.062 · respaldo con restauración REAL **18/18** + DOWN drill · fidelidad: divergencia `fn_validate_document_transition` DESAPARECIDA (restantes = stream-ahead de R-17, ajeno) · `ledger-sync-check` MATCH 95→**96** (SIN_APLICAR 56→55) · sonda R-12 VERDE. Trazabilidad de la rectificación del ledger cerrada documentalmente (mecanismo fila 114; autorizaciones RECTAUTH-20261215-22-1/-25-1/-104-1 con la 104 sin usar — bloqueada por CHECK de 64 hex ante hash real de 65). Mantener separado: R-21 LOTE 2, fila 104, 7 FICHERO_DESCONOCIDO, aplicación §11g de R-17. Evidencia: `audit-evidence/r12-po-rollout-20261216/`.

> **Actualización 2026-12-16 (ADNEGOCIO-R12-M1-CONTROLLED-PRODUCTION-ROLLOUT-001):** **R-12 M1 APLICADO Y VERIFICADO EN PRODUCCIÓN** — migración `20261215150000` por canal gobernado §11g (aplicador versionado; archivo completo en UNA llamada transaccional; HTTP 201, 13:02:13-13:02:17 UTC), **ledger fila 115** (sha256 programático `6a50a90a…` == archivo de main). Preflight real: `origin/main` `da617074d` (PR #1851/#1854/#1848/#1856 MERGED; único PR abierto #1857 sin migraciones). PRE fail-closed 13/13 · POST 19/19 (cuerpo == migración byte-exacto; 9 triggers; mapa de 9 entradas; ACL/INVOKER intactas; **rechazo en vivo** `ERR_INVALID_TRANSITION` por probe transaccional con ROLLBACK; cero escrituras parciales — estados/conteos/integridad contable idénticos al pre-M1; FAC-0009 intacto). Respaldo fresco 13.144.488 bytes con restauración REAL en PG 17.12 aislada (17/17 conteos idénticos + hash de ledger idéntico + FAC-0009 + rect 22/25 idénticas) + **DOWN drill probado** (M1→DOWN→re-M1: datos sin cambios) + copia cifrada al propietario. Reconciliación: batería 32/32 post · **fidelidad FULL 7/7 restaurada** (687 idénticas + 5 declaradas) · `ledger-sync-check` MATCH 94→95, SIN_APLICAR 55→54, 10 bloqueantes sin cambio (73/100/104 + 7 FICHERO_DESCONOCIDO, deuda preexistente) · `check-writers` 377 OK · `risk-scan --strict` 18/18 · gate SQL estático + en vivo TODO PASS. **R-12 sigue OPEN con progreso parcial ampliado** (3/4 superficies en producción; residual `purchase_orders` = decisión §6 fila 3 + misión independiente; dictamen de la misión: la decisión NO afecta a M1 — expediente §7). Mantener separado de: decisión `purchase_orders`, R-21 LOTE 2, incidencia hash fila 104, 7 FICHERO_DESCONOCIDO. Evidencia: `audit-evidence/r12-m1-rollout-20261216/`.
> **Actualización 2026-12-16 (ADNEGOCIO-LEDGER-HASH-RECTIFICATION-PRODUCTION-ROADMAP-REBASELINE-001):** rebaseline completo del roadmap a estado verificado: mecanismo de rectificación aplicado en producción (fila 114) + filas 22/25 rectificadas (MATCH_RECONCILED ×2) + fila 104 BLOQUEADA por limitación del CHECK (`^[0-9a-f]{64}$`) ante un hash almacenado de 65 caracteres; R-12/landing/#1848 clasificados; línea Responsive & UX con 5 pilotos cerrados; M1-M5 priorizadas. Evidencia: `audit-evidence/ledger-rect-prod-20261216/`.
>
> **Actualización 2026-12-14 (ADNEGOCIO-R21-LOT1-PRODUCTION-ROLLOUT-001):** **R-21 SEC-002 LOTE 1 APLICADO EN PRODUCCIÓN** — migración `20261213140000` aplicada por canal gobernado §11g (aplicador `s11g-apply-step.mjs` paso `r21`; PRE 5/5, POST 8/8 + ampliado 17/17 con autorización en vivo: anon/no-miembro→42501, miembro/service_role→permitido), ledger **fila 113**, batería dedicada **19/19** pre y post en la aislada, **fidelidad FULL 7/7 con 684 idénticas + 5 declaradas** (antes 682+7 — las 2 RPC dejan de ser divergencia), allowlist 119→117, respaldo fresco con prueba de restauración real (conteos idénticos + par FAC-0009 intacto). **R-21 sigue OPEN (progreso parcial):** pendiente LOTE 2, 6 escritores en superficies certificadas (§6 fila 3) y predicados con actor explícito. Incidencia de auditoría documentada: fila 104 del ledger (A1 vales) con sha256 mal transcrito — **no corregida** (ledger append-only; evidencia `audit-evidence/r21-lot1-rollout-20261215/LEDGER-FILA-104-INCIDENCIA.md`). Ver `docs/audits/R-21-SEC002-AUTH-PRIMITIVE-LOT1-20261213/` §6-§7 y `worklog/14122026-r21-lot1-production-rollout.md`.
>
> **Actualización 2026-12-14 (ADNEGOCIO-F5-S11G-PRODUCTION-ROLLOUT-001):** **F5 APLICADA Y VERIFICADA EN PRODUCCIÓN** — las 8 operaciones del dictamen GO (A1/A2/A2b/A3/A4/B/C1/C2) ejecutadas por canal gobernado §11g con PRE/POST fail-closed, respaldo con prueba de restauración real, fidelidad E2E 7/7 (682 idénticas), suite aislada 252/252 y ledger completo (filas 104, 106-112); **R-07/R-08/R-09/R-16/R-19 → VERIFIED**. R-21 LOTE 1 `20261213140000` queda pendiente de su propia misión (excluida de F5). Ver §11 de `docs/audits/ADNEGOCIO-ARCH-FIN-F5-001/PRODUCTION-PREFLIGHT.md` y `worklog/14122026-f5-s11g-production-rollout.md`.
>
> **Actualización 2026-12-12 (ADNEGOCIO-ARCH-ROADMAP-F5-REBASELINE-001):** OLA 1 verificada y aplicada; F4 cerrada con certificación completa; riesgos R-08/R-09/R-16/R-19 SOLVED (VERIFIED pendiente §11g); F5 rebaselined sobre 7 migraciones candidatas con preflight de producción completado. Ver `docs/audits/ADNEGOCIO-ARCH-FIN-F5-001/PRODUCTION-PREFLIGHT.md`.
>
> **Original (2026-12-09, ADNEGOCIO-ARCH-GLOBAL-001):** auditoría arquitectónica integral — 14 dominios, 326 endpoints, 677 RPC, hallazgos H-01..H-23 clasificados en 5 olas. Ninguna misión se implementó en la auditoría original. Ver `DIAGNOSTICO.md`, `DATA-ACCESS-MAP.md`, `DOMAIN-MATRIX.md`, `DATABASE-SECURITY.md`, `TECHNICAL-DEBT.md`, `METRICS.json`.
