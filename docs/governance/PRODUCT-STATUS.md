# PRODUCT-STATUS — Estado real de ADNegocio

> **Documento ejecutivo.** Qué es el producto, qué está demostrado, qué no funciona y qué
> decide el propietario. Fotografía: **2026-12-22** · SHA `d982c8ce0` (`origin/main`).
> Clasificación de evidencias: VERIFIED-REPO (comprobado en el repo) · MEASURED-LOCAL (medido
> local y reproducible) · VERIFIED-GITHUB (comprobado en GitHub/Vercel) · REPORTED-UNVERIFIED
> (comunicado, sin contraste) · NOT-ASSESSED (no evaluado).

---

## 1. Qué es ADNegocio

POS multi-tienda y gestión de costos (Resolución 148/2023 — fichas de costo con desglose por
renglones A/B/C/D) con: inventario y movimientos, recepciones/compras, cuentas por cobrar y
pagar, caja con arqueo, finanzas contables (partida doble, ledger de migraciones con hashes),
mensajería WhatsApp/Telegram, reportes PDF/Excel/Word, catálogo maestro multi-tienda,
sincronización offline (Dexie) e IA integrada (chat con z.ai/GLM, Gemini, OpenAI-compatible).

**Stack:** Next.js 16 (App Router) + React 19 + TypeScript 5.9 + Tailwind 4/shadcn + Supabase
(PostgreSQL + Auth + RLS + Storage) + Socket.io (servidor custom, PM2 local) + Vercel (producción)
+ Sentry/OpenTelemetry.

**Escala (2026-12-22, `d982c8ce0`):** 2.225 archivos TS/TSX en `src/` · 330 rutas API ·
623 archivos de tests unitarios · 110 specs E2E · 683 migraciones SQL · 6.234 commits.

## 2. Qué está DEMOSTRADO (verificado con evidencia)

| Capacidad | Estado | Evidencia |
|---|---|---|
| Despliegue de producción sobre main | ✅ VERIFIED-GITHUB | Vercel producción **READY** en `d982c8ce` (dpl_2Y53mw, 2026-12-22); build exitoso con type-check activo (`ignoreBuildErrors` solo con `PERF_AUDIT_BUILD=1`) |
| Seguridad P1 (OLA 1) | ✅ VERIFIED | F1 BOLA cross-store, F2 idempotency_registry, F3 audit_events, D14 rutas alternativas: aplicadas y verificadas en producción (ledger filas 101-103; merges #1813/#1816/#1817) |
| Integridad financiera (OLA 2, F5) | ✅ VERIFIED | 8 operaciones §11g (2026-12-14); backfill CxC 1.072/1.072; FAC-0009 intacto; R-07/08/09/16/19 → VERIFIED |
| Fidelidad BD producción↔stream | ✅ VERIFIED (con 3 paquetes pendientes, ver §3) | `verify-e2e-fidelity` FULL 7/7, 0 divergencias (2026-12-16, tras R-17 fila 117); **hoy existen 3 migraciones stream-ahead** (R-23/R-24/R-34) pendientes §11g |
| Gateways de dominio (OLA 3) | ✅ VERIFIED (F6a–F6e, F7) | Puertas por dominio (config, catálogo, mensajería, caja) + F7 Finanzas (#1897, merge 2026-12-22); línea base UI-Supabase **438 → 277 puntos** (gate local PASS 2026-12-22); paridad financiera F7 con 12 fixtures dorados |
| CSRF + rate limiting (F10) | ✅ VERIFIED | Cobertura 220/223 escrituras (3 exclusiones justificadas) + 66 claves evadibles corregidas + checks 6/7 fail-closed del gate TS (gate local PASS 2026-12-22) |
| Contrato de seguridad estático | ✅ MEASURED-LOCAL | `security-contract-test-static`: 238/238 migraciones representadas, 0 divergencias bloqueantes (2026-12-22) |
| Auditoría de dependencias | ✅ MEASURED-LOCAL | `audit-gate`: 0 critical/0 high, 3 moderadas no bloqueantes (glob, minimatch ×2) (2026-12-22) |
| Backups con restauración REAL | ✅ VERIFIED (bajo demanda) | Volcados lógicos con restauración probada en instancia aislada (13/13, 17/17, 18/18 conteos idénticos + DOWN drill) en F5/R-12/R-17; copia cifrada al propietario (2026-12-15/16) |
| Contrato 503 del ajuste extraordinario | ✅ MEASURED-LOCAL | Batería `cash-report-adjustments-disabled.test.ts` **13/13 PASS** sobre main (2026-12-22) |
| ESLint sin errores | ✅ MEASURED-LOCAL | 0 errores (1.717 warnings — deuda, ver [OPEN-ITEMS](./OPEN-ITEMS.md) OI-022) |
| Registro de riesgos consistente | ✅ MEASURED-LOCAL | `risk-scan`: esquema + MD↔JSON consistentes, 39 riesgos, 20 sondas (2026-12-22) |

## 3. Qué NO funciona o está pendiente (resumen ejecutivo)

Detalle completo y priorizado en [OPEN-ITEMS.md](./OPEN-ITEMS.md). Lo esencial:

1. **GitHub Actions no arranca** (R-38, desde 2026-12-20 ~23:59Z): todo CI y los programados
   fallan al arranque. Los merges del 2026-12-22 (F7 + registro v2.36) entraron **sin verificación
   de CI** (checks vacíos); su compensación: Vercel producción READY + batería P2 13/13 local +
   gates estáticos locales en verde. **Requiere el propietario** (billing/cuota o incidente).
2. **3 migraciones stream-ahead sin aplicar §11g** (R-23/R-24/R-34): producción diverge del
   stream; el cron de reservas vencidas (INV-004) no opera hasta aplicar R-24.
3. **Funciones visibles rotas a la espera de decisión del propietario**: alta de claves IA
   (503 estable — §4.3.9) y cambio de plan/impuestos vía RLS (42501 — §4.3.10). Mitigadas por
   las puertas F6a con autorización server-side.
4. **Deuda de decisión del propietario**: 10 ítems WAITING_OWNER (ver tabla ejecutiva de
   OPEN-ITEMS): fila 104, R-33 (definición de «pagado»), R-13 (vales), R-28, R-35 (rotación de
   credenciales — incluye una clave Google API expuesta como nombre de rama), F16, limpieza
   pick3_*, §4.3.9/§4.3.10.
5. **Bug de integridad documentado**: trigger `prevent_cash_closure_edit` hace no-op todo
   DELETE sobre `cash_closures` (exige migración §11g).
6. **Deuda medida de mantenibilidad** (F12–F15): 59 archivos huérfanos ≈10.052 líneas; espejo
   WhatsApp/Telegram 5.180 líneas duplicadas; dependencias sin uso; i18n/fetch pendientes de
   medir. Prioridad P3.
7. **Ciclo diario de riesgos en rojo técnico**: `risk-scan --strict` exit 1 (drift de sonda
   R-33 tras F7 + cola AUTO R-30/R-32) — la herramienta no distingue falso positivo de
   regresión hasta actualizarla (OI-003).

## 4. Cómo se opera y se gobierna

- **Cambios a producción**: canal gobernado §11g (Management API) con PRE/POST fail-closed,
  autorización por lote del propietario, respaldo con restauración probada y filas de ledger.
  Regla operativa vigente: *ninguna escritura a BD compartida sin autorización explícita por
  lote*.
- **Ciclo diario de riesgos**: `risk-scan.mjs` + agente diario (1 riesgo AUTO/día), registro
  MD+JSON en el mismo commit, estados OPEN→…→SOLVED→VERIFIED con evidencia obligatoria.
- **CI**: 9 workflows (ci, security-gate, sql-security-gate, test-coverage, e2e-isolated
  manual, daily-audit, exchange-rates…). **Hoy sin capacidad de ejecución** (R-38).
- **Branch protection** de `main` aplicada (R-36 VERIFIED 2026-12-12; re-verificación remota
  con el PAT actual no posible — 403 por permisos; verificación documentada del propietario).

## 5. Dónde está cada cosa

Ver [DOCUMENTATION-MAP.md](./DOCUMENTATION-MAP.md) (fuente de verdad por dominio) y el
[centro de control](./README.md).

---

*Creado por `ADNEGOCIO-DOCUMENTATION-GOVERNANCE-AND-PRODUCT-READINESS-001` (2026-12-22).*
