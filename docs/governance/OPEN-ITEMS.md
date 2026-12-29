# OPEN-ITEMS — Registro central de problemas y acciones pendientes de ADNegocio

> **Documento canónico de lo que le falta al producto.** Solo contiene asuntos identificados con
> evidencia en código, documentación, auditorías, riesgos, pruebas u operaciones. No es una lista
> de deseos ni un roadmap: el roadmap arquitectónico ([ROADMAP.md](../audits/ADNEGOCIO-ARCH-GLOBAL-001/ROADMAP.md))
> define las iniciativas; aquí se registra su estado real y su próximo paso accionable.
>
> **Fotografía:** 2026-12-22 · SHA `d982c8ce0` (`origin/main`) · Registro de riesgos v2.36.
> Reconciliado por `ADNEGOCIO-DOCUMENTATION-GOVERNANCE-RECONCILIATION-002` (2026-12-22, PR #1900):
> cifras del censo, totales de la vista ejecutiva y fichas OI-002/OI-003/OI-007 verificadas
> contra el árbol y las evidencias.
> Riesgos formales: la fuente de verdad sigue siendo
> [RISK-REGISTER.md](../quality/business-rules/RISK-REGISTER.md) (39 riesgos); aquí solo se
> **referencian** con su estado y prioridad de acción.

---

## 1. Vista ejecutiva

| Indicador | Valor |
|---|---|
| **Elementos activos** | **34** (29 verificados fila a fila en la tabla §2 — reconciliación 002 — + OI-031 y OI-032 por F8 lote 1 + OI-033 por F8 lote 2 + OI-034 y OI-035 por F8 lote 3)
| P0 — Crítica | **0** |
| P1 — Alta | **1** (OI-001) |
| P2 — Media | **14**
| P3 — Baja | **19** |
| Bloqueados (BLOCKED) | 1 (OI-016 — exige análisis contable del propietario) |
| Pendientes del propietario (WAITING_OWNER) | **10** — **6 decisiones** de producto/técnicas (OI-004, OI-005, OI-017, OI-019, OI-020, OI-029) + **4 acciones o autorizaciones operativas** (OI-001, OI-002, OI-007, OI-018) |
| Riesgos aceptados (referenciados, no ítems activos) | R-31 (churn de funciones) · filas 73/100 del ledger · `NEXT_PUBLIC_USE_V2_*` (ver [§2](#2-tabla-priorizada)) |
| Resueltos pendientes de verificación | 1 en este registro (OI-030, corregido por esta misión) + 3 riesgos SOLVED del registro (R-23/R-24/R-34 → ver OI-002) |

**Lectura honesta:** no existe ningún bloqueo que impida operar el producto en producción hoy.
El mayor riesgo real es de **proceso**: sin CI verificable (OI-001/R-38) ningún cambio futuro
puede validarse en remoto, y la cola del propietario (10 ítems: 6 decisiones + 4 acciones
operativas) congela funciones visibles para el usuario (claves IA, impuestos, vales,
definición de «pagado»).

**Clasificación de lo que espera al propietario** (detalle en cada ficha):
- **Decisiones de negocio/técnicas con opciones** (6): OI-004 (ACL claves IA), OI-005 (ACL
  impuestos/plan), OI-017 (definición de «pagado» A/B), OI-019 (política de vales), OI-020
  (enfoque de snapshot base), OI-029 (limpieza `pick3_*`).
- **Autorizaciones/acciones operativas** (4): OI-001 (revisar billing/cuota de Actions),
  OI-002 (autorizar ventana §11g — la ejecución es de ingeniería), OI-007 (revocar/rotar la
  clave expuesta y decidir limpieza), OI-018 (autorizar migración M2).
- **Acciones de ingeniería ejecutables** (sin decisión pendiente): OI-003, OI-006, OI-008–OI-015,
  OI-021–OI-028 (cola AUTO y misiones por dominio).
- **Riesgos aceptados** (referenciados, sin ítem activo): ver §4.
- **Bloqueos externos**: OI-016 (análisis contable pendiente) y OI-001 (plataforma GitHub).

---

## 2. Tabla priorizada

| Prioridad | ID | Problema | Dominio | Estado | Impacto | Próxima acción |
|---|---|---|---|---|---|---|
| P1 | [OI-001](#oi-001) | GitHub Actions en fallo de arranque total (R-38) — cuota/cuenta | OPS | WAITING_OWNER | Sin CI verificable en remoto | Propietario: revisar billing/cuota de Actions |
| P2 | [OI-002](#oi-002) | 3 migraciones stream-ahead sin aplicar §11g (R-23/R-24/R-34) | OPS | WAITING_OWNER | Producción diverge del stream | Ventana §11g y aplicación gobernada |
| P2 | [OI-003](#oi-003) | `risk-scan --strict` en rojo tras merge F7 (drift de sonda R-33) | CALIDAD | OPEN | Ciclo diario de riesgos degradado | Actualizar fallback de la sonda al nuevo servicio |
| P2 | [OI-004](#oi-004) | Alta de claves IA rota: `save_ai_api_key` ininvocable (§4.3.9) | SEGURIDAD/PRODUCTO | WAITING_OWNER | Función visible del usuario en 503 | Propietario: restaurar EXECUTE o aprobar wrapper |
| P2 | [OI-005](#oi-005) | RLS-UPDATE de `tax_configurations`/`store_exchange_rates` roto (§4.3.10) | SEGURIDAD/PRODUCTO | WAITING_OWNER | Cambio de plan/impuestos falla 42501 | Propietario: restaurar EXECUTE `has_store_role_as` o refactorizar políticas |
| P2 | [OI-006](#oi-006) | `prevent_cash_closure_edit` convierte DELETE en no-op silencioso | BUG (BD) | OPEN | Integridad: borrados «exitosos» sin efecto | Migración de trigger (ventana §11g) |
| P2 | [OI-007](#oi-007) | Credenciales sin rotar; clave Google API expuesta como nombre de rama (R-35) | SEGURIDAD | WAITING_OWNER | Clave viva en historial/evidencia | Rotar credenciales de larga vida |
| P2 | [OI-011](#oi-011) | F11 — higiene BD: 3 funciones deprecated, drift ×3, grants del ajustador | BD | OPEN | Superficie y deuda de BD | 1-2 migraciones + decisión `cancel_transfer` |
| P2 | [OI-017](#oi-017) | R-33 — 3 definiciones de «pagado» coexistentes | PRODUCTO/ARCH | WAITING_OWNER | Incoherencia potencial de informes | Propietario: opción A o B |
| P2 | [OI-018](#oi-018) | Fila 104 del ledger: rectificación bloqueada por CHECK de 64 hex | BD | WAITING_OWNER | Ledger con 1 hash no reconciliable | Autorizar ampliación del CHECK (M2) |
| P2 | [OI-019](#oi-019) | R-13 — vale de salida en 1 paso sin aprobación | PRODUCTO/SEGURIDAD | WAITING_OWNER | Riesgo de negocio en salidas de inventario | Propietario: política de aprobación |
| P2 | [OI-021](#oi-021) | R-21 LOTE 2 — completar primitiva de autoría (SEC-002) | SEGURIDAD/ARCH | OPEN | Allowlist sin mínimos | Migraciones L2 (parte tras R-28) |
| P3 | [OI-008](#oi-008) | F8 — rutas service-role artesanales (67 según B-2; 50 archivos hoy) | ARCH | OPEN | Lecturas sin RLS como barrera final | Normalización por dominio |
| P3 | [OI-009](#oi-009) | F9 — validación de entrada y errores uniformes | ARCH/CALIDAD | OPEN | Contratos API inconsistentes | Helper central parse+error-map |
| P3 | [OI-010](#oi-010) | F6a-2 — 2 escrituras directas en `user-service.ts:92/125` | ARCH | OPEN | Última escritura UI→tabla fuera de puerta | Migrar a puerta existente |
| P3 | [OI-012](#oi-012) | F12 — 59 archivos huérfanos ≈10.052 líneas + 14 shadcn sin uso | DEUDA | OPEN | Mantenibilidad | 3 lotes con re-verificación |
| P3 | [OI-013](#oi-013) | F13 — duplicación estructural WhatsApp/Telegram (5.180 líneas) | DEUDA | OPEN | Doble mantenimiento | Consolidar tras F6c ✓ |
| P3 | [OI-014](#oi-014) | F14 — dependencias sin uso (4 gráficos, 2 XLSX+2 CSV, 8 @types) | DEUDA | OPEN | Bundle y riesgo de supply-chain | Uninstall + bundle-gate |
| P3 | [OI-015](#oi-015) | F15 — i18n 27% claves sin consumidor + 101 fetch sin abort (P4 roadmap) | DEUDA | OPEN | Rendimiento cliente y ruido | Medir impacto real antes de tocar |
| P3 | [OI-016](#oi-016) | F16 — PT001 rama de sobrepago (decisión contable) | ARCH | BLOCKED | Rama muerta con reglas contables | Análisis contable del propietario |
| P3 | [OI-020](#oi-020) | R-28 — esquema base fuera de migraciones (P4 roadmap) | BD | WAITING_OWNER | Drift prod documentado | Propietario: snapshot canónico |
| P3 | [OI-022](#oi-022) | ESLint: 1.717 warnings (0 errores) | CALIDAD | OPEN | Ruido que oculta señales | Presupuesto decreciente por lote |
| P3 | [OI-023](#oi-023) | Responsive/UX: 10 frentes medidos pendientes + verificación física | UX | OPEN | Experiencia en áreas secundarias | Pilotos siguientes del diagnóstico |
| P3 | [OI-024](#oi-024) | H-08 — rutas whatsapp de solo lectura con cliente anon | SEGURIDAD | OPEN | Lecturas sin sesión (documentado) | Incluir en puerta de mensajería |
| P3 | [OI-025](#oi-025) | Worklog ausente de la misión de estabilización 2026-12-22 | DOC | OPEN | Hueco de trazabilidad cronológica | Redactar worklog retrospectivo con evidencia |
| P3 | [OI-026](#oi-026) | Registro v2.36 cita run erróneo (E2E en vez de CI) | DOC | OPEN | Evidencia citada no corresponde | Corregir cita en el próximo ciclo |
| P3 | [OI-027](#oi-027) | R-30 — `docs/branch-protection.md` obsoleto (80% vs 50/40/40/45) | DOC | OPEN | Documentación engañosa de protección | Actualizar doc (cola AUTO del ciclo) |
| P3 | [OI-028](#oi-028) | R-32 — 1 warning fail-silent en `withAuth` | CALIDAD | OPEN | Degradación silenciosa de auth | Remediar warning (cola AUTO) |
| P3 | [OI-029](#oi-029) | Limpieza de esquema de objetos `pick3_*` (decisión técnica separada) | BD | WAITING_OWNER | Esquema con tablas huérfanas | Propietario: decidir limpieza |
| — | [OI-030](#oi-030) | Badge README «Architecture Integrity 9.2/10» sin método | DOC | RESOLVED_PENDING_VERIFICATION | Autoevaluación sin evidencia vigente | Verificar este PR (elimina el badge) |
| P2 | [OI-031](#oi-031) | 39 tests de Vitest fallan en `main@8b84c2e0` (8 archivos: fechas comparativas, KPI, exporters, paridad F7) | CALIDAD | OPEN | Suite completa roja en main; la atribución por PR exige reproducción sobre main | Clasificar (fecha/Hora Habana vs UTC) y reparar por familia |
| P2 | [OI-032](#oi-032) | 13 rutas crean el cliente admin con `await import('@supabase/supabase-js')` + `SERVICE_ROLE_KEY` (fuera de la fábrica y del conteo estático) | SEGURIDAD/ARCH | OPEN | Creación inline de cliente privilegiado no visible a los gates estáticos (H-24 se lee como 5, real = 18) | F8: sustituir por la fábrica y cubrir con puerta de dominio; añadir detección de import dinámico al inventario |
| P3 | [OI-033](#oi-033) | 2 specs E2E de comisiones fallan en `main@a46bbad5c` por causas preexistentes (`cash-report-commissions-period` A1 → 422; `commissions-payment-date-picker` → timeout) | CALIDAD | OPEN | 8 casos del reporte de comisiones por fecha de pago quedan sin certificar en E2E | Sembrar saldo de caja en el spec A1 (o decidir el guard físico) y revisar el selector de fecha; re-ejecutar completo |
| P2 | [OI-034](#oi-034) | Productos con `tenant_id NULL` no son actualizables con el cliente de sesión (`products_tenant_update` exige igualdad de tenant) → la puerta de fichas de costo conserva una excepción admin acotada para el enlace FK `products.cost_sheet_id` | SEGURIDAD | OPEN | Escritura privilegiada mínima en una puerta de dominio | Propietario: decidir backfill de `tenant_id` o RPC de enlace; retirar la excepción |
| P3 | [OI-035](#oi-035) | `@codex security review` no se inicia en el repositorio (solicitado dos veces en #1918, sin reacción ni estado) | CALIDAD | OPEN | Revisión de seguridad automatizada indisponible; se sustituye por revisión manual | Propietario: revisar configuración de Codex; repetir solicitud en la siguiente PR de accesos privilegiados |

---

## 3. Fichas de detalle

### OI-001 · GitHub Actions en fallo de arranque total — cuota/cuenta (R-38)

| Campo | Valor |
|---|---|
| Tipo | OPS / BLOCKER externo |
| Estado | WAITING_OWNER |
| Severidad / Prioridad | ALTA / **P1** (el registro puntúa el riesgo P3 por impacto directo; aquí se eleva la prioridad de **acción** porque bloquea la verificación remota de TODO cambio futuro — dependencia de todos los demás ítems) |
| Dominio | CI / Infraestructura |
| Descripción | Desde 2026-12-20 ~23:59Z todos los workflows (CI, Test Coverage, Security Audit, programados Exchange rates y Daily AI Audit) fallan al **arranque**: 0 pasos ejecutados, ~8 s, `runner_id=0`, logs inexistentes (BlobNotFound). El YAML es idéntico al que corrió verde a las 22:56–22:57Z del mismo día. |
| Impacto | Ningún merge puede verificar CI (los merges del 2026-12-22, incluido F7, entraron sin checks); el ciclo diario de riesgos no puede validar con CI; los programados operativos (tasas de cambio, auditoría diaria) no corren. |
| Evidencia | Registro v2.36 (riesgo R-38, clase HUMAN) · API GitHub 2026-12-22: runs 51060998321/51061073470 (CI sobre merges `1a66c87e`/`d982c8ce`) con jobs `runner_id=0`, 0 steps · última frontera verde 2026-12-20 22:57Z (runs 50691660693/50691660713/50691660688, branch `docs/risk-reconcile-20261220`) · el CI de la rama del fix R-37 (run **50691559001**, 2026-12-20 22:56Z) fue SUCCESS. |
| Reproducción | `GET /repos/Nardian90/Costpro/actions/runs?per_page=12` → todos `failure` con fecha > 2026-12-20 23:59Z; jobs con `steps=[]`. |
| Solución esperada | Propietario revisa billing/cuota de GitHub Actions (o incidente de plataforma); al restablecerse, re-ejecutar el pipeline de main y el ciclo diario. |
| Criterios de aceptación | CI + Test Coverage + Security en SUCCESS sobre el HEAD vigente de `main`; los programados completan pasos. |
| Dependencias | Ninguna técnica; es la primera de la lista. |
| Responsable | Propietario (cuenta GitHub); ingeniería re-valida después. |
| Próxima acción | Propietario: revisar Settings → Billing (Actions minutes / inclusión del repo) o abrir ticket a GitHub si es incidente. |
| Última verificación | 2026-12-22 · `d982c8ce0` (API GitHub, lectura) |
| Referencias | [RISK-REGISTER.md](../quality/business-rules/RISK-REGISTER.md) R-38 · [QUALITY-BASELINE.md](./QUALITY-BASELINE.md) §CI |

### OI-002 · 3 migraciones stream-ahead sin aplicar por el canal gobernado §11g

| Campo | Valor |
|---|---|
| Tipo | OPS / BD |
| Estado | WAITING_OWNER (ventana §11g) |
| Severidad / Prioridad | MEDIA-ALTA / P2 |
| Dominio | Base de datos / Producción |
| Descripción | Tres riesgos en estado **SOLVED (no VERIFIED)**: sus migraciones están en el stream de `main` pero **pendientes de aplicación productiva §11g**. **Las tres NO representan el mismo tipo de divergencia** (reconciliación 002, lectura de las cabeceras diagnósticas de cada migración):
• **R-23** `20261217000000` — el guard de `conversion_factor > 0` **ya vive en producción FUERA DE BANDA** (snapshot 2026-08-28:997/2502); la migración lo versiona con DO block idempotente (normalización NULL/≤0→1 + SET NOT NULL/DEFAULT + ADD CONSTRAINT mismo nombre/def). Aplicación esperada como **no-op funcional**: convergencia de reproducibilidad y auditoría.
• **R-24** `20261218130000` — la regla INV-004 existe como DISEÑO pero está MUERTA en producción (ningún `cron.schedule` aparece jamás en el stream); la migración agenda el pg_cron horario `release_expired_reservations`. Su aplicación es una **ACTIVACIÓN FUNCIONAL REAL**: libera reservas ACTIVE >24 h y desbloquea stock; los documentos PENDIENTE asociados quedarán en fail-closed de `confirm_transfer` (por diseño).
• **R-34** `20261219120000` — RLS **ya habilitado en vivo** en las 4 tablas (medido en aislada, espejo del baseline); la migración versiona el estado + 3 policies fuera de banda (tax_configurations ya estaba versionada; idempotency_keys sigue default-deny sin policies). Aplicación esperada **NO-OP** (patrón R-23). |
| Impacto | La BD de producción diverge del stream de migraciones (ledger con paquete SIN_APLICAR; rompe la fidelidad 7/7 alcanzada el 2026-12-16) — divergencia **contable/de gobernanza** en los tres casos. Solo R-24 cambia comportamiento funcional visible al aplicarse (desbloqueo de stock reservado). R-23/R-34 mantienen invariantes vivos NO reproducibles desde la cadena versionada (riesgo de re-provisión). |
| Evidencia | `risk-register.json` v2.36: entradas R-23/R-24/R-34 (`status=SOLVED`, evidencia «aplicación §11g pendiente del canal gobernado, paquete SIN_APLICAR +1»); migraciones presentes en `supabase/migrations/` (verificado en `d982c8ce0`); última aplicación §11g documentada: fila 118 (R-21 LOTE 2, 2026-12-18). Reconciliación 002: lectura de las 3 migraciones y su clasificación por tipo de divergencia ([EVIDENCIA-METRICAS §11](../audits/ADNEGOCIO-DOCUMENTATION-GOVERNANCE-AND-PRODUCT-READINESS-001/EVIDENCIA-METRICAS.md)). **Verificación en BD en vivo: PENDIENTE** (no autorizada en estas misiones; el estado vivo citado proviene de mediciones fechadas: snapshot 2026-08-28 y aislada CostproE2E 2026-12). |
| Solución esperada | Ventana §11g del propietario: aplicar los 3 paquetes por el canal gobernado (Management API) con verificación PRE/POST, registrar filas de ledger y re-ejecutar `ledger-sync-check`; para R-24, informar al propietario del efecto funcional esperado ANTES de aplicar (liberación de reservas expiradas). **No ejecutar ninguna migración fuera del canal §11g ni sin autorización expresa.** |
| Criterios de aceptación | Ledger con filas nuevas §11g; fidelidad 7/7 restaurada (0 divergencias) verificada en vivo; R-23/R-24/R-34 → VERIFIED en el registro con evidencia de aplicación. |
| Dependencias | OI-001 no bloquea la aplicación (§11g es canal directo), pero sin CI no hay verificación de regresión previa. |
| Responsable | Propietario (autorización) · ingeniería (ejecución). |
| Próxima acción | Incluir los 3 paquetes en la siguiente ventana §11g. |
| Última verificación | 2026-12-22 · `d982c8ce0` |
| Referencias | [RISK-REGISTER.md](../quality/business-rules/RISK-REGISTER.md) R-23/R-24/R-34 · [PRODUCT-STATUS.md](./PRODUCT-STATUS.md) |

### OI-003 · `risk-scan --strict` en rojo tras el merge de F7 (drift de la sonda R-33)

| Campo | Valor |
|---|---|
| Tipo | CALIDAD / Herramienta de gobernanza |
| Estado | OPEN (nuevo, detectado por esta misión) |
| Severidad / Prioridad | MEDIA / P2 |
| Dominio | Ciclo diario de riesgos |
| Descripción | La sonda R-33 de `scripts/quality/risk-scan.mjs` (líneas 452–517; fallback declarado en la línea 495) enumera los archivos TS/TSX que combinan `from('payment_transactions')` con `.insert(`/`.upsert(` y tolera **uno solo** como «fallback documentado»: `src/app/api/cash-report/adjustments/route.ts`. F7 (PR #1897, merge 2026-12-22) movió el INSERT legítimo del ajuste extraordinario a `src/server/finanzas/service.ts:1038-1039` (`ref_type='adjustment'` con idempotency_key); la ruta ya no escribe (solo queda el comentario de la línea 27). Resultado: la sonda reporta «writers TS directos fuera del fallback documentado: src/server/finanzas/service.ts» y `--strict` sale con **exit 1**. Es un **falso positivo estructural de detección** (drift de la sonda tras un refactor legítimo), NO una regresión del producto: el writer es el mismo ajuste extraordinario, ahora en la capa de servicio. El riesgo de FONDO de R-33 (tres definiciones de «pagado» coexistentes) sigue abierto y es independiente de la sonda (ver OI-017). |
| Impacto | El ciclo diario de riesgos (que arranca con `risk-scan --strict`) queda en rojo y no distingue por sí solo este falso positivo de una regresión real; la cola AUTO se degrada. **No afecta al producto en producción.** |
| Evidencia | MEASURED-LOCAL 2026-12-22 sobre `d982c8ce0`: `node scripts/quality/risk-scan.mjs --strict` → exit 1 con `risk_still_open` para **R-30, R-32, R-33, R-35 y R-36-local** (no solo R-33); nota de R-33: «writers TS directos…: src/server/finanzas/service.ts». Lectura del código reconciliada (002): sonda en `risk-scan.mjs:452-517`; INSERT legítimo en `service.ts:1038-1039`; `route.ts` sin escrituras (comentario l.27). |
| Reproducción | `node scripts/quality/risk-scan.mjs --strict; echo $?` → 1. |
| Solución esperada | **Tarea técnica separada** (requiere modificar código de la sonda — fuera del alcance de una misión documental): actualizar el fallback documentado al servicio de dominio (o generalizar a la pareja ruta/servicio de la familia cash-report). Sin allowlists artificiales, sin suprimir riesgos reales y sin cambiar la semántica fail-closed. **Corregir R-33 NO garantiza por sí solo `--strict` exit 0**: la cola incluye R-30, R-32, R-35 (exposición histórica versionada) y R-36-local (verificación remota del PAT: 403). |
| Criterios de aceptación | (1) La sonda R-33 reconoce la ubicación legítima del writer tras F7 (servicio de dominio) manteniendo la detección de writers NO legítimos. (2) Los riesgos reales siguen visibles: R-30/R-32/R-35 y el R-33 de fondo (OI-017) no quedan enmascarados por la corrección. (3) El resultado de `--strict` se interpreta según el modelo de riesgo vigente: rojo = cola de riesgos sondeados abiertos por atender (incluye R-35 mientras la exposición histórica siga versionada), no necesariamente una regresión del producto. |
| Dependencias | Ninguna; compatible con OI-027/OI-028 (misma cola). |
| Responsable | Ingeniería (misiones de código; fuera del alcance de una misión documental). |
| Próxima acción | Misión técnica corta de mantenimiento del ciclo (código, separada de esta misión documental): sonda R-33 + R-30 (doc) + R-32 (warning) en un PR. |
| Última verificación | 2026-12-22 · `d982c8ce0` |
| Referencias | Expediente [ADNEGOCIO-DOCUMENTATION-GOVERNANCE-AND-PRODUCT-READINESS-001](../audits/ADNEGOCIO-DOCUMENTATION-GOVERNANCE-AND-PRODUCT-READINESS-001/INFORME.md) |

### OI-004 · Alta de claves IA rota: `save_ai_api_key/3` ininvocable desde la app (§4.3.9)

| Campo | Valor |
|---|---|
| Tipo | SEGURIDAD / PRODUCTO / DECISION |
| Estado | WAITING_OWNER |
| Severidad / Prioridad | ALTA / P2 |
| Dominio | Configuración de tienda / ACL de BD |
| Descripción | El alta de claves IA de la puerta `/api/store-config/*` (F6a) devuelve **503 estable**: `save_ai_api_key/3` es ininvocable (W9-F06 revocó EXECUTE a `authenticated`; el guard `auth.uid()` rechaza a service_role) y `pgp_sym_encrypt` no es llamable por PostgREST. Los writes históricos de claves IA **nunca funcionaron en producción** (hallazgo F6a 2026-12-18). |
| Impacto | Función visible del usuario (guardar clave de IA por tienda) imposible; mitigada por autorización server-side documentada en la puerta. |
| Evidencia | ROADMAP §4.3.9 y §3.4 (hallazgo F6a medido en vivo); expediente F6a `worklog/18122026-gw-f6a-store-config-001.md`; la puerta devuelve 503 estable (verificado en vivo en F6a). |
| Solución esperada | Decisión del propietario: (a) restaurar `EXECUTE` a `authenticated` (1 línea + §11g) o (b) aprobar wrapper RPC. Con cualquiera, el alta funciona sin cambios de código. |
| Criterios de aceptación | Alta/rotación de clave IA desde la UI funciona end-to-end y queda auditada. |
| Dependencias | Ventana §11g para la opción (a). |
| Responsable | Propietario (decisión) · ingeniería (ejecución). |
| Próxima acción | Propietario: elegir opción (a) o (b). |
| Última verificación | Estado documentado 2026-12-18 (F6a); re-Referenciado 2026-12-22 en `d982c8ce0` (REPORTED-UNVERIFIED en vivo por esta misión). |
| Referencias | [ROADMAP.md](../audits/ADNEGOCIO-ARCH-GLOBAL-001/ROADMAP.md) §4.3.9 |

### OI-005 · RLS-UPDATE de `tax_configurations` / `store_exchange_rates` roto para authenticated (§4.3.10)

| Campo | Valor |
|---|---|
| Tipo | SEGURIDAD / PRODUCTO / DECISION |
| Estado | WAITING_OWNER |
| Severidad / Prioridad | ALTA / P2 |
| Dominio | Configuración de tienda / RLS |
| Descripción | Las políticas UPDATE referencian `has_store_role_as`, cuya EXECUTE para `authenticated` fue revocada (W9-F06): **todo update autenticado falla 42501** a la hora de cambiar plan/impuestos (verificado en vivo incluso para admins). El toggle de impuestos histórico estaba ROTO en producción (hallazgo F6a); la puerta `/api/store-config/*` mantiene autorización server-side documentada como mitigación. |
| Impacto | Funciones visibles (plan, toggle de impuestos) dependen de la puerta; la vía RLS directa queda inoperante. |
| Evidencia | ROADMAP §4.3.10; hallazgo F6a verificado en vivo 2026-12-18; sonda local R-36 (branch protection) sin relación. |
| Solución esperada | Decisión del propietario: restaurar EXECUTE de `has_store_role_as` o refactorizar las políticas; mientras tanto la puerta F6a documenta la autorización server-side. |
| Criterios de aceptación | Update de `tax_configurations`/`store_exchange_rates` por vía autenticada legítima funciona y audita. |
| Dependencias | Ventana §11g. |
| Responsable | Propietario (decisión) · ingeniería (ejecución). |
| Próxima acción | Propietario: elegir restauración de EXECUTE vs refactor de políticas. |
| Última verificación | Documentado 2026-12-18 (F6a); re-referenciado 2026-12-22. |
| Referencias | [ROADMAP.md](../audits/ADNEGOCIO-ARCH-GLOBAL-001/ROADMAP.md) §4.3.10 |

### OI-006 · `prevent_cash_closure_edit` convierte todo DELETE sobre `cash_closures` en no-op silencioso

| Campo | Valor |
|---|---|
| Tipo | BUG (base de datos) |
| Estado | OPEN (exige migración) |
| Severidad / Prioridad | ALTA / P2 |
| Dominio | Caja / Triggers |
| Descripción | El trigger `prevent_cash_closure_edit` retorna `NEW` en BEFORE DELETE: **todo DELETE sobre `cash_closures` es un no-op silencioso** (PostgREST responde 200, la fila persiste). Verificado con sonda contra la BD aislada en F6d. |
| Impacto | Integridad de datos: llamadas de borrado «exitosas» que no borran nada; riesgo de confusión operativa y de scripts que asumen el borrado. |
| Evidencia | `worklog/19122026-gw-f6d-caja-001.md` (hallazgo preexistente documentado, verificado con sonda); ROADMAP F6d. |
| Reproducción | DELETE sobre `cash_closures` (BD aislada) → 200 y fila persistente. |
| Solución esperada | Migración que corrija el trigger para DELETE (bloquear o borrar explícitamente, según política). |
| Criterios de aceptación | DELETE sobre `cash_closures` se comporta según la política decidida (403/404 explícito o borrado real), con test en BD aislada. |
| Dependencias | Ventana §11g; decisión menor de política (bloquear vs permitir). |
| Responsable | Ingeniería. |
| Próxima acción | Incluir en el paquete F11/OI-011 de higiene BD. |
| Última verificación | Documentado 2026-12-19 (F6d). |
| Referencias | [ROADMAP.md](../audits/ADNEGOCIO-ARCH-GLOBAL-001/ROADMAP.md) §3.4 |

### OI-007 · Credenciales de larga vida sin calendario de rotación; clave Google API expuesta como nombre de rama (R-35)

| Campo | Valor |
|---|---|
| Tipo | SECURITY / DECISION |
| Estado | WAITING_OWNER (riesgo OPEN, clase HYBRID) |
| Severidad / Prioridad | ALTA / P2 |
| Dominio | Gestión de secretos |
| Descripción | R-35: credenciales de larga vida (PAT, service_role, access token) sin calendario de rotación. La sonda de secretos detecta un secreto real versionado: `audit-evidence/20260911-rem-po-1-recovery/raws/03-remote-refs.txt` contiene un nombre de rama igual a una **clave de API de Google** (`refs/heads/AIzaSy…`, capturada de `git ls-remote` el 2026-09-11) — la clave quedó expuesta como nombre de rama del remoto y persiste en el historial del repo. `.env` correctamente ignorado. **Reconciliación 002 (2026-12-22) — qué se pudo verificar y qué no (clave NO reproducida en ningún artefacto):**
• **VERIFICADO — exposición histórica confirmada:** el patrón de clave Google sigue presente en el archivo de evidencia versionado (1 coincidencia de 39 caracteres, commit `0b7e726fc`, expediente 20260911).
• **VERIFICADO — la rama remota con ese nombre SIGUE EXISTIENDO hoy:** consulta de refs vía API el 2026-12-22: 1 de 1.589 ramas de `refs/heads` coincide con el patrón (nombre no reproducido aquí).
• **NO VERIFICABLE en esta misión — validez/actividad actual de la clave:** comprobarla requeriría usarla (no autorizado); el trabajo previo NO demuestra que siga activa, ni tampoco que esté revocada.
• **NO VERIFICABLE — revocación efectiva y restricciones de uso:** solo visibles por el propietario en Google Cloud Console. |
| Impacto | Clave potencialmente comprometida mientras el propietario no la revoque: la exposición es triple y persistente (refs del remoto + archivo de evidencia versionado + historial Git). Riesgo de abuso de cuota de los servicios de IA. No se oculta ni se rebaja este estado para mejorar ningún dictamen. |
| Evidencia | MEASURED-LOCAL 2026-12-22: sonda R-35 de `risk-scan.mjs` → `secret_hits=[audit-evidence/.../03-remote-refs.txt]`; verificación de patrón en el archivo (contenido NO reproducido). VERIFIED-GITHUB 2026-12-22 (reconciliación 002): `GET /repos/…/git/refs/heads` → 1.589 ramas, 1 con patrón de clave Google (existencia: SÍ). Método completo sin exponer el valor: [EVIDENCIA-METRICAS §10](../audits/ADNEGOCIO-DOCUMENTATION-GOVERNANCE-AND-PRODUCT-READINESS-001/EVIDENCIA-METRICAS.md). |
| Solución esperada | (1) **Propietario:** revocar la clave expuesta en Google Cloud Console y crear una nueva si se usa (la revocación NO se ejecuta por iniciativa del agente); (2) propietario decide el borrado de la rama remota residual y el tratamiento del archivo de evidencia (enmascaramiento con redacción anotada — sin reescribir historial Git); (3) calendario de rotación de credenciales de larga vida. |
| Criterios de aceptación | Credencial anterior revocada (verificado por el propietario en la consola); exposición histórica tratada (rama eliminada y/o evidencia enmascarada según decisión del propietario); sonda R-35 sin hits de secretos reales. |
| Dependencias | Propietario (revocación y decisiones); OI-001 no lo bloquea. |
| Responsable | Propietario. |
| Próxima acción | Propietario: revocar la clave Google API en Google Cloud Console y evaluar la eliminación de la rama remota con ese nombre + enmascaramiento del expediente. |
| Última verificación | 2026-12-22 · refs remotas + patrón en evidencia (reconciliación 002); validez de la clave: NO VERIFICADA |
| Referencias | [RISK-REGISTER.md](../quality/business-rules/RISK-REGISTER.md) R-35 |

### OI-011 · F11 — higiene del contrato BD

| Campo | Valor |
|---|---|
| Tipo | ARCH / BD |
| Estado | OPEN |
| Severidad / Prioridad | MEDIA / P2 |
| Dominio | Base de datos |
| Descripción | 3 funciones deprecated vivas; drift LIVE-vs-stream ×3; grants UPDATE latentes del ajustador. Coordinar con ventana §11g. |
| Impacto | Superficie de BD y deuda certificada (DATABASE-SECURITY §4.2/§5; H-15/H-14/H-07). |
| Evidencia | ROADMAP F11 (P2); `docs/audits/ADNEGOCIO-ARCH-GLOBAL-001/DATABASE-SECURITY.md`. |
| Solución esperada | 1-2 migraciones de higiene + decisión de producto `cancel_transfer /2` vs `/3`. |
| Criterios de aceptación | 0 funciones deprecated vivas; drift resuelto o documentado; grants del ajustador acordes a su rol. |
| Dependencias | Ventana §11g; decisión `cancel_transfer` (propietario). |
| Próxima acción | Redactar la decisión `cancel_transfer` y preparar migraciones. |
| Última verificación | Estado ROADMAP 2026-12-20 (PENDIENTE). |
| Referencias | [ROADMAP.md](../audits/ADNEGOCIO-ARCH-GLOBAL-001/ROADMAP.md) §3.5 |

### OI-017 · R-33 — tres definiciones coexistentes de «pagado»

| Campo | Valor |
|---|---|
| Tipo | PRODUCTO / ARCH / DECISION |
| Estado | WAITING_OWNER (opción A vs B) |
| Severidad / Prioridad | ALTA / P2 |
| Dominio | Finanzas / reportes |
| Descripción | Coexisten 3 definiciones de «pagado»: columna desnormalizada del trigger, calculador TS de CxP y SQL del Reporte de Entrega. Expediente canónico del censo: `docs/audits/R-33-PAID-DEFINITIONS-CANONICAL-MAP-20261214/` (sonda estructural con 5 señales). |
| Impacto | Riesgo de informes con criterios distintos de «pagado» según la superficie. |
| Evidencia | Registro R-33 (OPEN, AUTO, P2); sonda local R-33 (además del drift de OI-003); expediente 2026-12-14. |
| Solución esperada | Propietario elige: **A** consolidación canónica (`document_paid_state`) o **B** batería de paridad. |
| Criterios de aceptación | Una única definición canónica (A) o suite de paridad verde documentada (B). |
| Dependencias | Ninguna técnica. |
| Responsable | Propietario (decisión). |
| Próxima acción | Propietario: decidir A o B. |
| Última verificación | 2026-12-22 · `d982c8ce0` |
| Referencias | [RISK-REGISTER.md](../quality/business-rules/RISK-REGISTER.md) R-33 |

### OI-018 · Fila 104 del ledger: rectificación bloqueada por CHECK de formato

| Campo | Valor |
|---|---|
| Tipo | BD / DECISION |
| Estado | WAITING_OWNER (autorización creada y sin usar) |
| Severidad / Prioridad | MEDIA / P2 |
| Dominio | Ledger de migraciones |
| Descripción | El hash almacenado real de la fila 104 mide 65 caracteres (error de transcripción histórico); el CHECK `rectifications_sha256_format` (`^[0-9a-f]{64}$`) y el trigger I4 hacen imposible insertar la rectificación. Autorización `RECTAUTH-20261215-104-1` creada, sin usar. |
| Impacto | El `ledger-sync-check` mantiene 1 bloqueante por fila 104 (10 bloqueantes totales); el hash documental no se puede reconciliar. |
| Evidencia | ROADMAP §3.3 (aplicación intentada con rollback limpio verificado); expediente `ADNEGOCIO-LEDGER-HASH-RECONCILIATION-001` §8-§9. |
| Solución esperada | Migración M2 que amplíe el CHECK (p. ej. `^[0-9a-f]{64,128}$` acotado) + re-batería + INSERT consumiendo la autorización. |
| Criterios de aceptación | Fila 104 → MATCH_RECONCILED; bloqueantes 10→9. |
| Dependencias | Autorización del propietario (relajar una protección certificada). |
| Responsable | Propietario (decisión) · ingeniería (migración M2). |
| Próxima acción | Propietario: autorizar M2. |
| Última verificación | Estado ROADMAP 2026-12-16 (bloqueada por limitación técnica del mecanismo). |
| Referencias | [ROADMAP.md](../audits/ADNEGOCIO-ARCH-GLOBAL-001/ROADMAP.md) §3.3, M2 |

### OI-019 · R-13 — vale de salida en 1 paso sin aprobación

| Campo | Valor |
|---|---|
| Tipo | PRODUCTO / SEGURIDAD / DECISION |
| Estado | WAITING_OWNER (riesgo OPEN, clase HUMAN) |
| Severidad / Prioridad | ALTA / P2 |
| Dominio | Inventario / vales |
| Descripción | El vale de salida directo en 1 paso sin aprobación persiste como riesgo de negocio; la decisión de política (cerrar el flujo directo o exigir aprobación) es del propietario. |
| Impacto | Salidas de inventario sin control de doble paso. |
| Evidencia | Registro R-13 (OPEN, HUMAN, P2, last_action 2026-11-30); ROADMAP §3.8. |
| Solución esperada | Decisión de política + implementación del flujo elegido. |
| Criterios de aceptación | Política documentada y flujo de vales acorde con test. |
| Dependencias | Propietario. |
| Próxima acción | Propietario: decidir política de vales. |
| Última verificación | 2026-12-22 · registro v2.36 |
| Referencias | [RISK-REGISTER.md](../quality/business-rules/RISK-REGISTER.md) R-13 |

### OI-021 · R-21 LOTE 2 — completar la primitiva de autoría (SEC-002)

| Campo | Valor |
|---|---|
| Tipo | SEGURIDAD / ARCH |
| Estado | OPEN (parte condicionada por R-28/OI-020) |
| Severidad / Prioridad | ALTA / P2 |
| Dominio | Autorización BD |
| Descripción | Restan del LOTE 2: `get_global_max_operation_date` + lecturas baseline-only + ~8 predicados con actor explícito. Los 6 escritores en superficies certificadas (§6 fila 3) quedan explícitamente EXCLUIDOS hasta decisión del propietario. LOTE 1 (fila 113) y LOTE 2 batch 1 (fila 118, 2026-12-18, allowlist 117→116) aplicados y verificados. |
| Impacto | Cierre progresivo de SEC-002; allowlist sin mínimos. |
| Evidencia | Registro R-21 (OPEN, AUTO, P2); ROADMAP M4; worklog `18122026-r21-lot2-batch2-remediation.md`. |
| Solución esperada | Migraciones L2 restantes; la parte baseline-only espera a R-28. |
| Criterios de aceptación | R-21 → VERIFIED con allowlist en mínimo acordado. |
| Dependencias | R-28 (OI-020) para la parte baseline-only. |
| Responsable | Ingeniería. |
| Próxima acción | Ejecutar el remanente autónomo del LOTE 2. |
| Última verificación | 2026-12-22 · registro v2.36 |
| Referencias | [RISK-REGISTER.md](../quality/business-rules/RISK-REGISTER.md) R-21 |

### OI-008 · F8 — rutas service-role artesanales

| Campo | Valor |
|---|---|
| Tipo | ARCH |
| Estado | OPEN (PENDIENTE en roadmap, P3) |
| Severidad / Prioridad | MEDIA / P3 |
| Dominio | Gateways / acceso a datos |
| Descripción | Normalizar las rutas service-role artesanales + 18 `createClient` inline + 6 singleton anon (hallazgo H-06). Referencia B-2: **67 rutas**; censo estático actual (2026-12-22): **50 archivos** bajo `src/app/api` mencionan service_role y 12 servicios de dominio lo usan (método: `rg -l`, incluye comentarios — cifra orientativa, la población certificada es la de B-2). La familia cash-report salió de esta población en F7. |
| Impacto | Lecturas/escrituras sin RLS como barrera final. |
| Evidencia | ROADMAP F8; censo local 2026-12-22 (`quality_baseline_metrics.py`). |
| Solución esperada | Normalización por dominio (stores, commissions, product-cost-sheets, fin config). |
| Criterios de aceptación | Población service-role reducida y justificada por dominio; gates en verde. |
| Próxima acción | Misión F8 por dominios. |
| Última verificación | 2026-12-22 · `d982c8ce0` |
| Referencias | [ROADMAP.md](../audits/ADNEGOCIO-ARCH-GLOBAL-001/ROADMAP.md) §2 F8 |

### OI-009 · F9 — validación de entrada y errores uniformes

| Campo | Valor |
|---|---|
| Tipo | ARCH / CALIDAD |
| Estado | OPEN (PENDIENTE, P3) |
| Severidad / Prioridad | MEDIA / P3 |
| Dominio | Contratos API |
| Descripción | Helper central parse+error-map, despliegue gradual por dominio (H-11). |
| Impacto | Contratos y errores heterogéneos entre rutas. |
| Evidencia | ROADMAP F9; F7 conservó errores históricos por compatibilidad. |
| Solución esperada | Helper central + migración gradual. |
| Criterios de aceptación | Contratos tipados y errores uniformes por dominio. |
| Próxima acción | Misión F9. |
| Última verificación | Estado ROADMAP 2026-12-20. |
| Referencias | [ROADMAP.md](../audits/ADNEGOCIO-ARCH-GLOBAL-001/ROADMAP.md) §2 F9 |

### OI-010 · F6a-2 — 2 escrituras directas en `user-service.ts:92/125`

| Campo | Valor |
|---|---|
| Tipo | ARCH |
| Estado | OPEN (residual documentado de F6a) |
| Severidad / Prioridad | MEDIA / P3 |
| Dominio | Usuarios / configuración |
| Descripción | Últimas 2 escrituras UI→tabla fuera de puerta (`user-service.ts` líneas 92/125). |
| Impacto | Excepciones restantes al perímetro UI-Supabase (línea base 277 puntos). |
| Evidencia | ROADMAP F6a residual; `worklog/18122026-gw-f6a-store-config-001.md`. |
| Solución esperada | Migrar a puerta existente (patrón F6a). |
| Criterios de aceptación | `check-writers` y gate UI-Supabase en verde sin excepciones nuevas. |
| Próxima acción | Misión corta F6a-2. |
| Última verificación | 2026-12-22 · gate UI-Supabase local PASS (277 puntos). |
| Referencias | [ROADMAP.md](../audits/ADNEGOCIO-ARCH-GLOBAL-001/ROADMAP.md) §3.4 |

### OI-012 · F12 — código muerto frontend

| Campo | Valor |
|---|---|
| Tipo | DEBT |
| Estado | OPEN (PENDIENTE; deuda medida) |
| Severidad / Prioridad | MEDIA / P3 |
| Dominio | Mantenibilidad |
| Descripción | 59 archivos huérfanos ≈10.052 líneas + 14 componentes shadcn sin uso + 3 backups versionados (B-4 §4). |
| Impacto | Mantenibilidad y ruido de análisis. |
| Evidencia | ROADMAP F12 (medición B-4 del 2026-12-09); sin re-medición en esta misión (REPORTED-UNVERIFIED vigencia de cifra histórica). |
| Solución esperada | 3 lotes con re-verificación por borrado. |
| Criterios de aceptación | Huérfanos retirados; build y tests en verde. |
| Próxima acción | Misión F12 por lotes. |
| Última verificación | Medición 2026-12-09 (METRICS.json). |
| Referencias | [ROADMAP.md](../audits/ADNEGOCIO-ARCH-GLOBAL-001/ROADMAP.md) §3.6 |

### OI-013 · F13 — duplicación estructural WhatsApp/Telegram

| Campo | Valor |
|---|---|
| Tipo | DEBT |
| Estado | OPEN (PENDIENTE; dependía de F6c ✓) |
| Severidad / Prioridad | MEDIA / P3 |
| Dominio | Mantenibilidad / mensajería |
| Descripción | Espejo WhatsApp/Telegram: 5.180 líneas duplicadas (B-4 §3). Desbloqueada tras F6c. |
| Impacto | Doble mantenimiento del espejo. |
| Evidencia | ROADMAP F13; worklog F6c. |
| Solución esperada | Consolidación estructural del espejo. |
| Criterios de aceptación | Un único motor con adaptadores; tests de mensajería en verde. |
| Próxima acción | Misión F13. |
| Última verificación | Estado ROADMAP 2026-12-20. |
| Referencias | [ROADMAP.md](../audits/ADNEGOCIO-ARCH-GLOBAL-001/ROADMAP.md) §3.6 |

### OI-014 · F14 — dependencias sin uso

| Campo | Valor |
|---|---|
| Tipo | DEBT |
| Estado | OPEN (PENDIENTE; candidata «misión de un día») |
| Severidad / Prioridad | BAJA-MEDIA / P3 |
| Dominio | Dependencias |
| Descripción | 4 sistemas de gráficos (2 sin uso), 2 XLSX + 2 CSV, 8 @types en runtime (H-19). Hoy: 130 dependencias directas + 26 dev (censo 2026-12-22). |
| Impacto | Bundle, superficie de supply-chain y advisories residuales (3 MODERATE hoy, 0 high/critical — audit-gate local PASS). |
| Evidencia | ROADMAP F14; `node scripts/ci/audit-gate.mjs` PASS local 2026-12-22 (3 moderadas: glob, minimatch ×2). |
| Solución esperada | Uninstall + bundle-gate. |
| Criterios de aceptación | Dependencias retiradas; bundle-gate y audit en verde. |
| Próxima acción | Misión F14 (rápida). |
| Última verificación | 2026-12-22 · `d982c8ce0` (audit-gate local) |
| Referencias | [ROADMAP.md](../audits/ADNEGOCIO-ARCH-GLOBAL-001/ROADMAP.md) §3.6 |

### OI-015 · F15 — i18n y rendimiento cliente (medir antes)

| Campo | Valor |
|---|---|
| Tipo | DEBT (P4 en roadmap) |
| Estado | OPEN (POTENCIAL — medir antes) |
| Severidad / Prioridad | BAJA / P3 |
| Dominio | i18n / rendimiento |
| Descripción | 27% de claves i18n sin consumidor; 30+ strings hardcodeados; 101 fetch sin abort (H-20/H-21). |
| Impacto | Rendimiento percibido y ruido de traducciones. |
| Evidencia | ROADMAP F15. |
| Solución esperada | Medir impacto real antes de tocar. |
| Criterios de aceptación | Medición de impacto documentada; luego decidir alcance. |
| Próxima acción | Medición (bundle/lighthouse) en misión futura. |
| Última verificación | Estado ROADMAP 2026-12-20. |
| Referencias | [ROADMAP.md](../audits/ADNEGOCIO-ARCH-GLOBAL-001/ROADMAP.md) §3.6 |

### OI-016 · F16 — PT001 rama de sobrepago (invariante D1)

| Campo | Valor |
|---|---|
| Tipo | ARCH / DECISION |
| Estado | BLOCKED (exige análisis y decisión contable) |
| Severidad / Prioridad | MEDIA / P3 |
| Dominio | Reglas contables |
| Descripción | Rama muerta de sobrepago en PT001 (D1); exige análisis contable y decisión de producto del propietario. |
| Impacto | Regla contable sin cerrar; código muerto condicional. |
| Evidencia | ROADMAP F16; expediente PTXXX D1. |
| Solución esperada | Análisis contable + decisión + implementación. |
| Criterios de aceptación | Invariante D1 definido y testeado. |
| Próxima acción | Propietario: análisis contable. |
| Última verificación | Estado ROADMAP 2026-12-20. |
| Referencias | [ROADMAP.md](../audits/ADNEGOCIO-ARCH-GLOBAL-001/ROADMAP.md) §3.6 |

### OI-020 · R-28 — esquema base fuera de migraciones + drift documentado

| Campo | Valor |
|---|---|
| Tipo | BD / DECISION (P4 en roadmap) |
| Estado | WAITING_OWNER (riesgo OPEN, clase HUMAN) |
| Severidad / Prioridad | ALTA / P3 |
| Dominio | Base de datos |
| Descripción | El esquema base vive fuera del stream de migraciones; drift de producción documentado. Bloquea la parte baseline-only de R-21 L2/M4. |
| Impacto | Divergencia estructural no versionada. |
| Evidencia | Registro R-28 (OPEN, HUMAN); ROADMAP §3.8. |
| Solución esperada | Snapshot canónico decidido por el propietario. |
| Criterios de aceptación | Esquema base versionado o snapshot canónico adoptado. |
| Próxima acción | Propietario: decidir el enfoque de snapshot. |
| Última verificación | 2026-12-22 · registro v2.36 |
| Referencias | [RISK-REGISTER.md](../quality/business-rules/RISK-REGISTER.md) R-28 |

### OI-022 · ESLint — 1.717 warnings (0 errores)

| Campo | Valor |
|---|---|
| Tipo | QUALITY / DEBT |
| Estado | OPEN |
| Severidad / Prioridad | MEDIA / P3 |
| Dominio | Calidad de código |
| Descripción | `bun run lint` sobre `d982c8ce0`: 1.717 warnings, 0 errores (12 auto-arreglables). Predominan reglas incrementales V2.x (botones crudos, exhaustive-deps). |
| Impacto | Ruido que oculta señales nuevas; deuda estable (misma cifra que la medición histórica). |
| Evidencia | MEASURED-LOCAL 2026-12-22: `bun run lint` → «✖ 1717 problems (0 errors, 1717 warnings)». |
| Solución esperada | Presupuesto decreciente de warnings por dominio (no supresión masiva). |
| Criterios de aceptación | Tendencia decreciente medida por misión; 0 errores mantenidos. |
| Próxima acción | Incluir presupuesto de lint en misiones de código por dominio. |
| Última verificación | 2026-12-22 · `d982c8ce0` |
| Referencias | [QUALITY-BASELINE.md](./QUALITY-BASELINE.md) |

### OI-023 · Responsive/UX — 10 frentes medidos pendientes

| Campo | Valor |
|---|---|
| Tipo | UX / PRODUCT |
| Estado | OPEN |
| Severidad / Prioridad | MEDIA / P3 |
| Dominio | UX / responsive |
| Descripción | 5 pilotos CERRADOS (POS tablet, Costeo Dinámico, Estructura de Costo, Fichas nav, Fichas tabs). Pendientes medidos: tabla editable del Experto, tabla de Vista Asistida, IPV, recibos térmicos/posventa, Configuración, Finanzas con datos contables, Storefront, AI chat, verificación en **dispositivos físicos** (barridos emulados 360–1920 px), sticky inerte del rail móvil. |
| Impacto | Experiencia degradada en áreas secundarias; sin verificación física. |
| Evidencia | ROADMAP §3.7 (lista medida del diagnóstico + deuda de cada piloto); worklogs `12122026-responsive-*.md` a `17122026-*`. |
| Solución esperada | Piloto dedicado por frente, con métricas BEFORE/AFTER reproducibles. |
| Criterios de aceptación | Cada piloto con PR funcional + documental y verificación en main. |
| Próxima acción | Elegir el siguiente piloto por impacto (candidato natural: tabla editable del Experto). |
| Última verificación | Estado ROADMAP 2026-12-20. |
| Referencias | [ROADMAP.md](../audits/ADNEGOCIO-ARCH-GLOBAL-001/ROADMAP.md) §3.7 |

### OI-024 · H-08 — rutas whatsapp de solo lectura con cliente anon

| Campo | Valor |
|---|---|
| Tipo | SECURITY |
| Estado | OPEN (documentado como excepción) |
| Severidad / Prioridad | MEDIA / P3 |
| Dominio | Mensajería |
| Descripción | Rutas whatsapp `metrics/group/invitations` siguen con cliente anon (lecturas). Documentadas por F6c. |
| Impacto | Lecturas sin sesión; superficie acotada. |
| Evidencia | ROADMAP F6c residual; worklog `19122026-gw-f6c-mensajeria-001.md`. |
| Solución esperada | Incluir en la puerta de mensajería. |
| Criterios de aceptación | Rutas bajo `withAuth`; E2E de denegación en verde. |
| Próxima acción | Incluir en F13/F8 de mensajería. |
| Última verificación | Estado ROADMAP 2026-12-20. |
| Referencias | [ROADMAP.md](../audits/ADNEGOCIO-ARCH-GLOBAL-001/ROADMAP.md) §3.4 |

### OI-025 · Worklog ausente de la misión de estabilización del 2026-12-22

| Campo | Valor |
|---|---|
| Tipo | DOC / trazabilidad |
| Estado | OPEN (nuevo, detectado por esta misión) |
| Severidad / Prioridad | BAJA / P3 |
| Dominio | Gobierno |
| Descripción | Los commits `8c98f572b` (fix P2 del flag §8 en POST adjustments, PR #1897) y `497995665` (restauración de identidad Git del propietario, PR #1899) están fusionados en main, pero **no existe worklog** `22122026-*` que documente esa misión (estabilización + identidad Vercel). Los mensajes de commit y el cuerpo de los PRs conservan la evidencia. |
| Impacto | Hueco en la cadena cronológica worklog↔misión↔merge. |
| Evidencia | `ls worklog/` (último: `21122026-po-resolver-edge-hardening-001.md`); `git log origin/main` muestra ambos commits del 2026-12-22; batería del fix verificada 13/13 PASS local (2026-12-22). |
| Solución esperada | Redactar worklog retrospectivo `22122026-pr-stabilization.md` con evidencia citada (commits, PRs, tests locales), marcado como reconstrucción. |
| Criterios de aceptación | Worklog presente y enlazado desde el expediente de esta misión. |
| Próxima acción | Redactar en la siguiente misión de ciclo. |
| Última verificación | 2026-12-22 · `d982c8ce0` |
| Referencias | Expediente de esta misión |

### OI-026 · Registro v2.36 cita un run de CI equivocado

| Campo | Valor |
|---|---|
| Tipo | DOC / evidencia |
| Estado | OPEN (nuevo, detectado por esta misión) |
| Severidad / Prioridad | BAJA / P3 |
| Dominio | Registro de riesgos |
| Descripción | El encabezado del registro (v2.36) dice «la CI de #1895 (run 50691558962 SUCCESS…)». La API muestra que el run **50691558962** es «E2E Aislado» (conclusion FAILURE); el CI SUCCESS real es el run **50691559001** (mismo SHA `c2c78c176`, mismo instante 2026-12-20T22:56:53Z). La sustancia del VERIFIED de R-37 se sostiene; la cita apunta al run equivocado. |
| Impacto | Evidencia citada no verificable tal cual; confusión en auditorías futuras. |
| Evidencia | VERIFIED-GITHUB 2026-12-22: `GET /actions/runs/50691558962` → E2E failure; `…/50691559001` → CI success (branch `fix/risk-37-20261220`, head `c2c78c176`). |
| Solución esperada | Corregir la cita del run en el próximo ciclo del registro (MD+JSON mismo commit). |
| Criterios de aceptación | Registro con el run correcto; risk-san en verde. |
| Próxima acción | Corrección en el ciclo diario siguiente. |
| Última verificación | 2026-12-22 · API GitHub |
| Referencias | [RISK-REGISTER.md](../quality/business-rules/RISK-REGISTER.md) |

### OI-027 · R-30 — `docs/branch-protection.md` obsoleto

| Campo | Valor |
|---|---|
| Tipo | DOC |
| Estado | OPEN (riesgo OPEN, clase AUTO — cola del ciclo diario) |
| Severidad / Prioridad | BAJA / P3 |
| Dominio | Documentación / gobierno |
| Descripción | El doc describe umbrales «cobre ≥80%» que no corresponden a los reales (50/40/40/45). |
| Impacto | Documentación engañosa sobre la protección de `main`. |
| Evidencia | Sonda R-30 local (2026-12-22): «umbrales reales=50/40/40/45; doc menciona 80%=true». |
| Solución esperada | Actualizar `docs/branch-protection.md` con los umbrales reales. |
| Criterios de aceptación | Sonda R-30 verde. |
| Próxima acción | Ciclo diario AUTO. |
| Última verificación | 2026-12-22 · `d982c8ce0` |
| Referencias | [RISK-REGISTER.md](../quality/business-rules/RISK-REGISTER.md) R-30 |

### OI-028 · R-32 — 1 warning fail-silent en `withAuth`

| Campo | Valor |
|---|---|
| Tipo | QUALITY |
| Estado | OPEN (riesgo OPEN, clase AUTO) |
| Severidad / Prioridad | BAJA / P3 |
| Dominio | Autorización |
| Descripción | `withAuth` degrada con warning de consola si falta service_role: queda 1 caso (se esperan 0 tras remediar). |
| Impacto | Degradación silenciosa de auth en configuraciones incompletas. |
| Evidencia | Sonda R-32 local (2026-12-22): «warnings fail-silent en withAuth: 1». |
| Solución esperada | Eliminar el caso con warning. |
| Criterios de aceptación | Sonda R-32: 0 warnings. |
| Próxima acción | Ciclo diario AUTO. |
| Última verificación | 2026-12-22 · `d982c8ce0` |
| Referencias | [RISK-REGISTER.md](../quality/business-rules/RISK-REGISTER.md) R-32 |

### OI-029 · Limpieza de esquema de objetos `pick3_*`

| Campo | Valor |
|---|---|
| Tipo | BD / DECISION técnica |
| Estado | WAITING_OWNER (decisión técnica separada del propietario) |
| Severidad / Prioridad | BAJA / P3 |
| Dominio | Base de datos |
| Descripción | La retirada funcional de pick3 (F6e) está completa; los objetos de BD `pick3_*` (tablas/funciones/triggers) persisten protegidos con datos históricos. Su limpieza de esquema es una decisión técnica separada (el roadmap la mantiene fuera del programa de modernización). |
| Impacto | Esquema con objetos huérfanos inactivos (sin consumidores funcionales). |
| Evidencia | ROADMAP F6e/M9 (2026-12-19); worklog `19122026-f6e-pick3-removal-001.md`. |
| Solución esperada | Decisión del propietario: conservar indefinidamente (datos históricos) o planificar limpieza con respaldo. |
| Criterios de aceptación | Decisión documentada en el registro. |
| Próxima acción | Propietario: decidir. |
| Última verificación | Estado ROADMAP 2026-12-19. |
| Referencias | [ROADMAP.md](../audits/ADNEGOCIO-ARCH-GLOBAL-001/ROADMAP.md) §4.3.4 |

### OI-030 · Badge del README «Architecture Integrity 9.2/10» sin método vigente

| Campo | Valor |
|---|---|
| Tipo | DOC |
| Estado | RESOLVED_PENDING_VERIFICATION (corregido por esta misión — verificar en este PR) |
| Severidad / Prioridad | BAJA / P3 |
| Dominio | Documentación raíz |
| Descripción | El README mostraba un badge de autoevaluación «Architecture Integrity 9.2/10» sin método reproducible ni fecha vigente (enlazaba a docs/audits histórico). Contradice el principio de no atribuir calificaciones no demostradas. |
| Impacto | Expectativa inflada en la puerta de entrada del repo. |
| Evidencia | `README.md` línea 6 (pre-misión); badge sin fuente de método. |
| Solución esperada | Sustituir el badge por el enlace al centro de control documental (estado real con método). **Hecho en esta misión.** |
| Criterios de aceptación | README sin badge sin método; enlace al centro de control presente. |
| Próxima acción | Verificar en el PR de esta misión. |
| Última verificación | 2026-12-22 |
| Referencias | [PRODUCT-STATUS.md](./PRODUCT-STATUS.md) |

---

## 4. Deuda y riesgos aceptados (referencia, sin ítem activo)

- **R-31 (ACCEPTED):** churn extremo de funciones (1.165 CREATE vs 456 únicas) — aceptado por el propietario.
- **Filas 73/100 del ledger:** divergencias legítimas documentadas (hash honesto); gobernanza opcional.
- **7 FICHERO_DESCONOCIDO** del ledger: clasificación conservada byte a byte.
- **`NEXT_PUBLIC_USE_V2_*`**: residuales mantenidos por decisión del propietario.
- **Identidad por IP en 2 rutas anónimas** de rate limiting (documentada en F10).

### OI-031 · 39 tests de Vitest fallan en `main@8b84c2e0` sin cambios de código

| Campo | Valor |
|---|---|
| Tipo | QUALITY |
| Estado | OPEN |
| Severidad / Prioridad | MEDIA / P2 |
| Dominio | Calidad / CI |
| Descripción | La suite Vitest completa ejecutada sobre `main@8b84c2e0` limpio (worktree, 2026-12-28) falla en **39 tests de 8 archivos**: `components/POSOperationDateSection.test.tsx`, `components/ValeSalidaCreateModal-fecha.test.tsx`, `components/dashboard-performance-kpi.test.tsx` (11), `lib/performance-kpi.test.ts` (20), `lib/res11-exporters.test.ts` (3), `lib/thermal-receipt.test.ts`, `work-dates/devolutions-fecha.test.tsx` y `server/f7-finanzas-parity.test.ts` (el fixture dorado espera 2 ajustes y el código devuelve 1). La mayoría son tests de fechas comparativas («hoy», «ayer», «este mes», FASE 8 A/B) — hipótesis a verificar: dependencia de la hora/fecha del entorno (Habana vs UTC), mismo fenómeno ya documentado en F6c para `transfers-gateway-routes.test.ts`. |
| Impacto | La suite completa no está verde en main; cada PR debe atribuir fallos reproduciéndolos sobre la base (coste por misión) y un regresión real puede ocultarse entre los preexistentes. |
| Evidencia | Worklog `worklog/28122026-gw-f8-comisiones-lote1-001.md` (misión F8 lote 1): 41 fallos en la rama → 39 reproducidos idénticos en `main@8b84c2e0` limpio; los 2 restantes eran contratos estáticos propios del cambio (corregidos). |
| Solución esperada | Clasificar cada familia (fecha/hora vs defecto de producto) y reparar con reloj inyectado; la paridad F7 requiere revisar el fixture dorado o el filtro horario. |
| Criterios de aceptación | `bunx vitest run` completo verde sobre `main` en dos ejecuciones en horas distintas (ventana Habana 00:00–06:00 incluida). |
| Dependencias | Ninguna. |

### OI-032 · Cliente admin creado con import dinámico en 13 rutas (fuera de la fábrica `supabase-admin`)

| Campo | Valor |
|---|---|
| Tipo | SEGURIDAD/ARCH |
| Estado | OPEN |
| Severidad / Prioridad | MEDIA / P2 |
| Dominio | Acceso privilegiado (F8 / H-24) |
| Descripción | 13 rutas crean el cliente `service_role` con `const { createClient } = await import('@supabase/supabase-js')` + `process.env.SUPABASE_SERVICE_ROLE_KEY` en lugar de la fábrica `src/lib/supabase-admin.ts` («All API routes MUST use this»): `product-cost-sheets`, `received-services`, `received-services/distribute`, `service-types`, `ofertas`, `ofertas/[ofertaId]`, `ofertas/export-pdf`, `exchange-rates`, `exchange-rates/manual`, `usage/alerts`, `usage/forecast`, `usage/summary`, `cron/usage-sync`. Otras 5 lo hacen con import estático. El conteo estático de H-24 («18 rutas con `createClient` inline») hoy solo detecta 5 si se miran los imports estáticos; la población real sigue siendo 18. |
| Impacto | Creación de cliente privilegiado no gobernada por la fábrica (sin null-check centralizado) e invisible para los gates que solo inspeccionan imports estáticos. |
| Evidencia | `docs/audits/ADNEGOCIO-ARCH-GLOBAL-001/evidence/inventario-h06-f8.md` (2026-12-28) + `grep -rln "await import('@supabase/supabase-js')" src/app/api`. |
| Solución esperada | F8: cada familia pasa a su puerta de dominio con el cliente admin obtenido por la fábrica solo donde el diseño lo justifique; añadir al inventario la detección de import dinámico. |
| Criterios de aceptación | (1) 0 rutas con `createClient(` propio bajo `src/app/api`; (2) `inventario-h06-f8.mjs` reporta `create_client_inline_dinamico: 0`; (3) las puertas afectadas con pruebas de autorización e aislamiento. |
| Dependencias | Lotes F8 posteriores (product-cost-sheets, received-services, exchange-rates, usage, ofertas). |


### OI-033 · 2 specs E2E de comisiones fallan en `main` por causas preexistentes

| Campo | Valor |
|---|---|
| Tipo | CALIDAD |
| Estado | OPEN |
| Severidad / Prioridad | BAJA / P3 |
| Dominio | E2E · Comisiones |
| Descripción | En la BD aislada CostproE2E, `e2e/cash-report-commissions-period.spec.ts` falla en su caso A1 («día de HOY: el detalle incluye el pago pagado hoy») con **422** al pagar: el spec paga una comisión en EFECTIVO desde una tienda E2E recién creada sin saldo físico en caja y el RPC `pay_commission` (guard físico por moneda) lo rechaza (`ERR_INSUFFICIENT_CURRENCY`). Por el modo serial del archivo, los 7 casos restantes (semántica D−2/HOY, rango sin duplicados, fecha futura, fecha anterior al último pago) quedan SIN ejecutar. Además `e2e/commissions-payment-date-picker.spec.ts` expira (180 s) en su caso de UI. Ambos ya estaban documentados en el worklog de F7 (2026-12-22) para el primero. |
| Impacto | La atribución por fecha de pago del Reporte Entrega (FIX-RE-1510 v2) no tiene certificación E2E completa aunque el producto la implemente; cada misión que toca comisiones debe reproducir el fallo sobre main para atribuirlo. |
| Evidencia | Reproducido idéntico sobre `main@a46bbad5c` limpio (servidor del propio clon en ese SHA, misma BD aislada) durante F8 lote 2: A1 422 + selector timeout + 7 did-not-run; `worklog/29122026-gw-f8-comisiones-pagos-001.md`. |
| Solución esperada | Sembrar saldo de caja en la tienda del spec antes de pagar en efectivo (o pagar por un medio sin guard físico) y revisar el selector de fecha del formulario de pago; mantener `--retries=0`. |
| Criterios de aceptación | Ambos specs en verde contra CostproE2E con net delta 0. |
| Dependencias | Ninguna. |


### OI-034 · Productos con `tenant_id NULL` no actualizables con sesión: excepción admin acotada en la puerta de fichas de costo

| Campo | Valor |
|---|---|
| Tipo | SEGURIDAD |
| Estado | OPEN |
| Severidad / Prioridad | MEDIA / P2 |
| Dominio | BD · RLS · Fichas de costo |
| Descripción | La única política UPDATE de `products` (`products_tenant_update`) exige `tenant_id = current_user_tenant_id()`; `products.tenant_id` no tiene default ni trigger (la puerta `productos` lo asigna desde la tienda al insertar, pero filas heredadas, importadas o creadas por rutas aún no migradas quedan en NULL — 12 de 41 en CostproE2E). Con el cliente de sesión, cualquier UPDATE sobre esas filas no aplica (ni siquiera para admin global). Al migrar `/api/product-cost-sheets` a sesión (F8 lote 3), el enlace `products.cost_sheet_id` (POST) y su limpieza (PATCH) habrían fallado en silencio para esos productos. |
| Impacto | `src/server/product-cost-sheets/service.ts` conserva dos escrituras privilegiadas acotadas en la puerta: (a) el cliente admin para `products.cost_sheet_id` (enlace/desenlace) y (b) la retirada lógica de una FC activa del producto registrada bajo otra tienda (dato huérfano del viejo POST cross-tienda; hallazgo Codex #1919), ambas tras acreditar por sesión que la FC y el producto pertenecen a una tienda donde el llamador tiene rol de escritura (las pruebas adversariales fijan el alcance). |
| Evidencia | Catálogo de CostproE2E (políticas, grants, triggers) consultado en solo lectura durante F8 lote 3; `src/__tests__/server/f8-product-cost-sheets-parity.test.ts` («excepción admin acotada», «tras un lote mixto…»); `worklog/29122026-gw-f8-fichas-costo-001.md`. |
| Solución esperada | Decisión del propietario: (a) backfill de `tenant_id` en `products` + default/trigger, o (b) RPC SECURITY DEFINER de enlace/desenlace de FC con verificación de tienda; en ambos casos retirar el cliente admin de la puerta. Requiere migración (no autorizada en esta misión). |
| Criterios de aceptación | La puerta de fichas de costo no importa `@/lib/supabase-admin`; `inventario-h06-f8.mjs` deja de atribuir privilegio a la familia; E2E de FC en verde con net delta 0. |
| Dependencias | Autorización para migración en producción; revisión de `productos` y otras puertas que escriben `products` con sesión. |

### OI-035 · La revisión de seguridad de Codex no se inicia en el repositorio

| Campo | Valor |
|---|---|
| Tipo | CALIDAD |
| Estado | OPEN |
| Severidad / Prioridad | BAJA / P3 |
| Dominio | Revisiones · GitHub |
| Descripción | `@codex security review` se solicitó dos veces en la PR #1918 (comentarios 8169771270 y 8169994215) sin reacción ni estado `security_review`; no consta ninguna revisión de seguridad en la PR #1917. La revisión de código de Codex sí funciona (completada sin hallazgos). |
| Impacto | Las PRs que afectan accesos privilegiados, autorización, RLS o aislamiento de tiendas carecen de la revisión de seguridad automatizada exigida por la política de fusión; se sustituye por revisión manual documentada en la PR (comentario 8170033150 de #1918). |
| Evidencia | Estado de comentarios de #1918 consultado vía API el 2026-12-29 (`security_review.status` ausente). |
| Solución esperada | Propietario: revisar la configuración del bot Codex (revisión de seguridad habilitada / plan) y repetir la solicitud en la siguiente PR de accesos privilegiados. |
| Criterios de aceptación | Una PR con cambios de autorización recibe `security_review` completada de Codex. |
| Dependencias | Configuración externa del propietario. |


## 5. Historial de cambios del registro

| Fecha | Cambio | Evidencia |
|---|---|---|
| 2026-12-22 | Creación del registro (30 ítems activos + 1 resuelto por la misión) a partir de ROADMAP, registro de riesgos v2.36, sondas locales y API GitHub. Detectados nuevos: OI-003 (drift sonda R-33), OI-025 (worklog ausente), OI-026 (cita de run), OI-030 (badge). | Misión `ADNEGOCIO-DOCUMENTATION-GOVERNANCE-AND-PRODUCT-READINESS-001`, SHA `d982c8ce0` |
| 2026-12-22 | **Reconciliación 002:** totales corregidos (29 ítems activos, no 30: P3 = 17, no 18; el ítem 30 del recuento anterior era OI-030 ya RESOLVED_PENDING_VERIFICATION) y WAITING_OWNER reclasificado (6 decisiones + 4 acciones/autorizaciones operativas — no son 10 «decisiones»); OI-002 diferenciado por tipo de divergencia (R-23 versionado de estado vivo / R-24 activación funcional / R-34 versionado no-op) con verificación en vivo pendiente; OI-003 precisado (mecánica de la sonda, falso positivo separado del riesgo de fondo OI-017, corrección = tarea técnica independiente, `--strict` rojo por cola R-30/R-32/R-33/R-35/R-36-local); OI-007 actualizado: rama remota con la clave como nombre VERIFICADA existente hoy (1/1.589 refs, valor no reproducido); validez de la clave NO verificable por el agente. | Misión `ADNEGOCIO-DOCUMENTATION-GOVERNANCE-RECONCILIATION-002`, PR #1900 |
| 2026-12-28 | **F8 lote 1 (ADNEGOCIO-ARCH-GW-F8-SERVICEROLE-NORMALIZATION-001):** inventario H-06 reconciliado (68 rutas con escritura directa / 52 service_role sobre `main@8b84c2e0`; +4 de F6c/F6d, −3 por F7/Stripe) y primera puerta de dominio de F8 (`src/server/comisiones`, familia de reglas). Nuevos ítems: OI-031 (39 tests preexistentes rojos en main, atribuidos por reproducción en worktree limpio) y OI-032 (13 rutas con cliente admin por import dinámico). | `docs/audits/ADNEGOCIO-ARCH-GLOBAL-001/evidence/inventario-h06-f8.md` · `worklog/28122026-gw-f8-comisiones-lote1-001.md` |
| 2026-12-29 | **F8 lote 2 (ADNEGOCIO-ARCH-GW-F8-SERVICEROLE-NORMALIZATION-002):** pagos de comisión tras la puerta `src/server/comisiones` con paridad FIN-014 byte a byte. Nuevo ítem: OI-033 (2 specs E2E de comisiones rojos en main por causas preexistentes, atribuidos por reproducción en `main@a46bbad5c` limpio). | `worklog/29122026-gw-f8-comisiones-pagos-001.md` |
| 2026-12-29 | **F8 lote 3 (ADNEGOCIO-ARCH-F8-AUTONOMOUS-COMPLETION-001):** PR #1918 fusionada (merge `4c3915f4f`); `/api/product-cost-sheets` y `/invalidate` tras la puerta `src/server/product-cost-sheets` con sesión + RLS, paridad 50/50 y 15 adversariales; brecha cross-tienda del POST cerrada. Nuevos ítems: OI-034 (excepción admin acotada para el enlace FK por `tenant_id NULL` en `products`, P2) y OI-035 (Codex security review no se inicia, P3). Activos 32 → 34. | `worklog/29122026-gw-f8-fichas-costo-001.md` |
