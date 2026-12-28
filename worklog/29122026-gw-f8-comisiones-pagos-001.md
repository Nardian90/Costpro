# Worklog — 2026-12-29 · ADNEGOCIO-ARCH-GW-F8-SERVICEROLE-NORMALIZATION-002 (F8, lote 2)

**Misión:** F8 — lote 2: **Comisiones / pagos**. Migrar `/api/commissions/payments` y `/api/commissions/payments/[id]` a la puerta de dominio `src/server/comisiones` creada en el lote 1, conservando **exactamente** el comportamiento vigente del pago de comisiones (regla **FIN-014**), con autorización explícita en servidor, pruebas adversariales, paridad byte a byte y E2E contra la BD aislada.
**Rama:** `arch/gw-f8-comisiones-pagos-20261229` (clon propio `/home/z/my-project/Costpro`; sin tocar otros checkouts ni worktrees).
**Base:** `origin/main` **`a46bbad5cbf1f7c6a7ce173f51ab6c881856ad2f`** = commit de fusión de la PR #1917 (lote 1).
**Autorización:** ninguna §11g — **0 migraciones, 0 DDL/DML, 0 escrituras en producción, 0 cambios de RLS/grants/triggers/funciones SQL**.

---

## Fase 0 — Fusión de la PR #1917 y preflight

- **PR #1917 (lote 1) fusionada con autorización expresa del propietario** tras verificar: PR abierta, head exacto `7b4a30ef7fa8f857df2a1f222e280b0f99e945d1`, base `main` = `4b3b1b01233c8ddc648a8f1d4768f1837a735741`, **8/8 checks verdes**, protección de `main` intacta (3 checks obligatorios, rama al día, 0 aprobaciones obligatorias, `enforce_admins` activo, ninguna revisión pendiente; Codex sin hallazgos).
- **Fusión:** método merge commit (el que usa el historial del repo), anclada con `expected_head_sha`. GitHub marca la PR `merged` a las 2026-12-28T22:15:15Z; **commit de fusión `a46bbad5cbf1f7c6a7ce173f51ab6c881856ad2f`** (padres `4b3b1b0123` y `7b4a30ef7`); `origin/main` apunta a él y lo contiene.
- **CI post-fusión sobre `a46bbad5c`:** CI ✓ · Test Coverage ✓ · Security CI Gate ✓ · **Vercel producción: despliegue completado** (runs 52397080356 / 52397080495 / 52397080404).
- R36 `fix/arch-r36-branch-protection` intocable (no se usó). Único worktree: el clon propio.
- Leídos: AGENTS.md, ROADMAP, DATA-ACCESS-MAP, OPEN-ITEMS, METRICS, worklog del lote 1, rutas y consumidores de pagos, políticas RLS vigentes de `commission_payments` y `commission_rules`, catálogo FIN-014.

## Fase 1 — Inventario de la familia de pagos (métodos implementados y consumidores)

| Ruta | Métodos | Qué hace (ANTES) | Cliente | Autorización (ANTES) |
|---|---|---|---|---|
| `/api/commissions/payments` | GET | Lista pagos por tienda (`commission_payments` + join `workers`), filtros `worker_id`/`status`, `limit` 50 (tope 200) | sesión + RLS | `store_id` UUID; **membresía solo por RLS** |
| | POST | Crea pago en borrador: valida rol, `canManageStore`, trabajador de la tienda, periodo; **recalcula `calculated_amount` en servidor** (FIX C5, motor `commission-engine`) salvo modo manual / reglas avanzadas; exige `manual_adjustment_reason` si final ≠ calculado; INSERT directo | sesión + RLS | rol global admin/manager + `canManageStore` (H-8) |
| `/api/commissions/payments/[id]` | GET | Pago por id acotado a la tienda activa del perfil | sesión + RLS | tienda derivada de `profiles.active_store_id`; RLS |
| | PATCH | `approve` / `cancel` → UPDATE directo; `pay` → **RPC `pay_commission`** (protocolo del cajón, guard físico por moneda, idempotencia) con reglas de fecha de pago y mapeo de errores (422/409/400/403) + fallback histórico si el RPC no existe | sesión + RLS | `pay`: `canManageStore` (FIN-014 §0.2) · `approve`/`cancel`: rol global admin/manager; **sin verificación explícita de membresía** (solo RLS) |

**`service_role`:** ninguno en la familia (0 rutas). **Consumidores UI:** `WorkersView.tsx` (listado, creación, acciones), `CommissionsManageModal.tsx` (listado por periodo, creación, confirmación de pago), `accounts_payable/PaymentModal.tsx` y `PaymentHistoryRow.tsx` (pago y lectura de un pago), todos vía `apiFetch`. **Relación con reportes:** la fecha de pago (`paid_at`, día de negocio) determina en qué día aparece el pago en el Reporte Entrega (`lib/cash-report/period-attribution`).

## Fase 2 — Implementación (misma puerta, sin arquitectura paralela)

- **`src/server/comisiones/contracts.ts`** (lote 1, ampliado): `createPaymentBodySchema` e `updatePaymentBodySchema` históricos VERBATIM, `parseListPaymentsQuery` (mismos cuerpos 400 históricos), cuerpos de error históricos, `extractPaymentIdFromPath`.
- **`src/server/comisiones/service.ts`** (lote 1, ampliado): `listPayments`, `createPayment`, `getPayment`, `updatePayment` (approve/pay/cancel) y `resolveActiveStore`. Lógica trasladada literalmente, incluidos el recálculo de importes, las reglas de fecha de pago, la invocación del RPC `pay_commission` con sus argumentos exactos, el mapeo de errores y el fallback histórico.
- **`src/server/comisiones/http.ts`**: sin cambios.
- **Rutas → adaptadores delgados** (72 y 64 líneas; antes 266 y 320). Validación con el contrato de la puerta en el adaptador; `withAuth` + `withSecurity` con las mismas claves (`commissions-payments:post|patch`).

**Autorización explícita añadida (espejo de las políticas RLS vigentes de `commission_payments`):**

| Operación | Rol (gate histórico, sin cambios) | Tienda |
|---|---|---|
| GET listado | — | **`canViewStore`** (nuevo: antes solo RLS) |
| POST alta | admin/superadmin/manager | `canManageStore` (histórico) |
| GET por id | — | **`canViewStore` sobre la tienda activa** (nuevo) |
| PATCH approve/cancel | admin/superadmin/manager | **`canViewStore`** (nuevo) |
| PATCH pay | `canManageStore` (histórico, FIN-014) + gate del RPC | tienda activa del perfil |

Cambios de comportamiento **solo para actores sin membresía** (fail-closed): listado sin membresía → **403** (antes 200 con lista vacía por RLS); lectura/acciones con tienda activa sin membresía → **403** (antes 404 por RLS); JSON malformado → 400 (antes excepción). Para los usuarios legítimos la respuesta es idéntica (paridad demostrada).

## Fase 3 — Paridad FIN-014 (byte a byte)

**Método:** las rutas ORIGINALES (extraídas de `a46bbad5c`) y las NUEVAS se ejecutan con el MISMO harness determinista (BD en memoria con visibilidad tipo RLS, reloj fijo, motor de comisión y calendario de negocio fijos, respuestas del RPC guionizadas). Se capturan status, cuerpo JSON y **los argumentos de cada invocación del RPC**. Fixture dorado: `src/__tests__/server/fixtures/f8-comisiones-pagos-golden.json` (generado desde la implementación anterior; script de captura `F8_CAPTURE=1 F8_TARGET=old`, documentado en el test).

**Resultado: 65/65 escenarios idénticos** (fixture capturado y verificado con la zona horaria del proceso fijada en UTC —la del servidor de producción—; comprobado también en `America/Havana` y `Asia/Shanghai`, porque el cálculo de fin de periodo del producto depende de la zona horaria, igual en la implementación antigua y en la nueva) — alta de pago (recálculo server-side, modo manual, reglas avanzadas, importe distinto con/sin motivo, trabajador inexistente o de otra tienda, duplicado 23505 → 409, errores de BD), lectura (encontrado, de otra tienda → 404, sin tienda activa → 400), pago (aprobado, desde borrador, encargado, ya pagado, estado inválido, fecha futura, fecha anterior al último pago, 422 saldo insuficiente, 409 concurrente, 400 estado inválido del RPC, 403 rol del RPC, fallback sin RPC, replay idempotente, error genérico), aprobar y cancelar, validación de payload. **El RPC `pay_commission` se invoca con los mismos 7 argumentos** (`p_payment_id, p_payment_method, p_reference, p_currency, p_exchange_rate, p_paid_at, p_user_id` = usuario de la sesión), con el cliente de sesión.

## Fase 4 — Pruebas adversariales de seguridad (15/15)

Sin membresía → 403 sin ejecutar consultas (listado, lectura, approve, cancel, pay) · rol insuficiente (clerk no crea/aprueba/paga; encargado no aprueba/cancela; encargado sí paga por `canManageStore`) · tienda A → pago de tienda B → 404 sin invocar el RPC · `store_id` ausente/no-UUID/ajeno → 400/400/403 · id inexistente o manipulado → 404/400 · payloads inválidos y JSON malformado → 400 · errores del RPC → 422/409/500 · replay idempotente → 200 sin escribir por cuenta propia · duplicado → 409 sin segundo pago · **la puerta jamás invoca el cliente admin** · invariante estático: adaptadores con `withAuth`/`withSecurity` y sin acceso Supabase directo; FIN-014: el RPC es el único canal de pago en la puerta. La ausencia de sesión (401) la aporta `withAuth` y la cubre `auth.spec.ts` en E2E.

## Fase 5 — Validación completa

| Batería | Resultado |
|---|---|
| Paridad FIN-014 (`f8-comisiones-pagos-parity.test.ts`) | **65/65 idénticos** |
| Seguridad/aislamiento (`f8-comisiones-pagos-security.test.ts`) | **15/15** |
| Puerta de reglas del lote 1 + regresión de consumidores (CommissionsManageModal, WorkersView, iteration-11-4, CP-UI-001) | **pasan, 0 fallos** (1 aserción estática de `iteration-11-4` actualizada para verificar la puerta, como el precedente F7) |
| TypeScript — superficie F8 (`tsconfig.mision-f8.json`) | **0 errores** · ESLint **0 errores** |
| Gates: TS checks 1-7 · UI-Supabase · CP-BRA-001 · `model:check` | **PASS / PASS / PASS / OK** |
| Suite Vitest completa | ver «Resultado de la suite completa» |
| **E2E `commissions-payments.spec.ts`** (BD aislada CostproE2E, `--retries=0`) | **todos sus casos PASSED** (alta de pago → 201, solapamiento → 400/409, ajuste sin motivo → 400, filtros) |
| E2E `cash-report-commissions-period.spec.ts` | **A1 FALLA: 422 al pagar** — **PREEXISTENTE** (reproducido idéntico sobre `main@a46bbad5c` limpio en el mismo entorno; ya documentado en el worklog de F7: el spec paga en efectivo sin sembrar saldo de caja). Los 7 casos restantes del archivo quedan sin ejecutar por el modo serial. **No corregido: es ajeno al lote** (el pago devuelve el mismo 422 con el código anterior y el nuevo). |
| E2E `commissions-payment-date-picker.spec.ts` (añadido por completitud, no exigido) | **timeout 180 s** — **PREEXISTENTE** (idéntico en `main@a46bbad5c`). |
| E2E smoke del CI (health, sentinel, auth, hygiene-probe, isolation-proof, inventory, pos-checkout, inventory-integrity) | **passed**; total de la corrida: 107 passed · 2 failed (los preexistentes) · 1 skipped · 7 did-not-run |
| Guardrail `data-hygiene-guard` | **PASS — net delta = 0** (stores=0, users=0) |
| Servidor al cierre | `.env` PRINCIPAL restaurado · PM2 online · health 200 |

### Resultado de la suite completa
**646 archivos (750 s): 8.645 passed · 39 failed · 95 skipped.** Los 39 fallos están EXACTAMENTE en los 8 archivos atribuidos como preexistentes en el lote 1 (OI-031: `POSOperationDateSection`, `ValeSalidaCreateModal-fecha`, `dashboard-performance-kpi` ×11, `performance-kpi` ×20, `res11-exporters` ×3, `thermal-receipt`, `devolutions-fecha`, `f7-finanzas-parity`), reproducidos entonces sobre `main@8b84c2e0` limpio; ninguno toca comisiones. **0 fallos introducidos por el lote 2.** (La suite de CI «Unit & Integration Tests» pasa en verde: esos 39 dependen del entorno local.)

## Fase 6 — Inventario antes / después (mismo método: `inventario-h06-f8.mjs`)

| Métrica | `main@8b84c2e0` (inicio de F8) | `main@a46bbad5c` (tras lote 1) | **Tras lote 2** |
|---|---|---|---|
| Rutas con escritura directa en el handler sin RPC/servicio | 68 | 66 | **64** (57 de datos + 7 solo auditoría) |
| … con `service_role` | 52 | 52 | **52** (sin cambio: pagos ya usaba cliente de sesión) |
| … con cliente de sesión | 16 | 14 | **12** |
| Rutas con `service_role` por cualquier vía | 221 | 221 | **221** (sin cambio) |
| Cliente admin creado inline (5 estático + 13 dinámico) | 18 | 18 | **18** (sin cambio) |
| Singleton anon (+ `createServerClient` sin token) | 6 (+3) | 6 (+3) | **6 (+3)** (sin cambio) |
| Rutas tras puerta de dominio | 95 | 97 | **99** |
| Dominio Comisiones | 0/7 tras puerta | 2/7 | **4/7** (reglas ×2 + pagos ×2); 0 escrituras directas en handlers |

**Lectura honesta (lo que NO mejoró):** las escrituras de pagos **no se convirtieron en RPC** — se **centralizaron** en la puerta. `src/server/comisiones/service.ts` mantiene 10 puntos de escritura directa (4 insert, 3 update, 3 delete: reglas, productos de regla, borrador de pago, approve/cancel, fallback) más el RPC `pay_commission`. Lo que se elimina es la lógica de acceso a datos duplicada en los handlers; la población de rutas con `service_role` (221) y de clientes admin inline (18) **no cambia en este lote**. La reducción de «rutas con escritura directa» refleja centralización, no eliminación de escrituras.

## Fase 7 — Observaciones y pendientes

- **F8 sigue PARCIAL.** Quedan 64 rutas con escritura directa en el handler (52 con `service_role`), 221 rutas con `service_role` por cualquier vía, 18 clientes admin inline, 6 singleton anon.
- **`approve`/`cancel` siguen siendo UPDATE directo** (política vigente sin decisión del propietario — FIX-C3). Convertirlos en RPC exigiría migración + decisión: fuera del alcance.
- **Fallback histórico** de pago si el RPC no existe: se conserva VERBATIM. Observación: la condición busca `does not exist` o `PGRST202` en el *mensaje*; el mensaje real de PostgREST («Could not find the function … in the schema cache») no contiene ninguna de las dos cadenas, por lo que en un entorno sin el RPC lo probable es un 500 en vez del fallback. Comportamiento preexistente, sin impacto donde el RPC existe (producción y CostproE2E).
- **Dependencia de zona horaria (preexistente):** el fin de periodo exclusivo del recálculo (`new Date(y, m, d)` → ISO) depende de la zona horaria del servidor. En el sandbox (UTC+8) excluye la venta del último día del periodo; en un servidor UTC no. Idéntico en ambas implementaciones (por eso no afecta a la paridad); registrado como observación para su misión.
- **Próximo lote propuesto:** ver ROADMAP (fila F8).
