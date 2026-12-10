# ADNEGOCIO-PTXXX-POSTGREST-REMEDIATION — Expediente de misión

**Misión:** PTXXX-001 — Saneamiento transversal de SQLSTATE personalizados `PTxxx` y contratos PostgREST.
**Fecha de apertura:** 2026-12-09.
**Base:** `main` = `7152ffcffb93a0b0ea8ac12fff0687c38101e62c` (post-merge PILOT-010 `ef7a689ee`, PR #1810).
**Rama:** `fix/ptxxx-postgrest-sqlstate-remediation-20261209`.

---

## 1. Diagnóstico inicial

**Hallazgo heredado (PILOT-009, experimento controlado 2026-12-08):** el PostgREST de
Supabase COLAPSA con **HTTP 502** («upstream connect error … protocol error») cuando una
función ejecuta `RAISE … USING ERRCODE = 'PTxxx'` (SQLSTATE custom no registrado). La
migración `20261208000100` corrigió `update_transaction_taxes` (retirando sus 3 cláusulas
PTxxx) y documentó **151 cláusulas ERRCODE PTxxx en archivos de migración** (referencia
histórica: 147 en funciones «otras» además de las 3 corregidas) como deuda para esta
misión dedicada.

**Re-verificación experimental de esta misión (FASE B, BD aislada CostproE2E, 2026-12-09,
sonda `scripts` del sandbox + evidencia `evidence/sonda-http-prefijo-antes.json`):**

| Sonda | Llamada | HTTP observado | Cuerpo |
|---|---|---:|---|
| P1 | `rpc/adjust_total_amount` con JWT autenticado no-admin (rama PT015 `ERR_UNAUTHORIZED`) | **502** | `upstream connect error or disconnect/reset before headers … protocol error` |
| P2 | CONTROL: `rpc/adjust_total_amount` con anon (sin EXECUTE) | 401 | `{"code":"42501","message":"permission denied for function adjust_total_amount"}` — limpio |
| P3 | `rpc/regularize_sale_payment` con service_role (camino exacto de las rutas servidoras) | **502** | `upstream connect error … protocol error` |
| P4 | CONTROL: `rpc/update_transaction_taxes` (saneada en PILOT-009, sin ERRCODE custom) con JWT no-admin | 400 | `{"code":"P0001","message":"ERR_TRANSACTION_NOT_FOUND: …"}` — limpio, código de negocio preservado |

Conclusión: el 502 es reproducible hoy en las funciones vivas con PTxxx; los errores de
permiso (42501) y los P0001 viajan limpios. Usuario efímero de la sonda eliminado con
`e2e_hard_delete_user` (verificación: perfil `[]`, auth 404).

## 2. Inventario forense (FASE A)

Fuentes: (a) análisis estático de las 668 migraciones en orden cronológico — script
`ptxxx-inventario.py` (sandbox); (b) sonda read-only `pg_proc` sobre **ambas** BD reales
(CostproBD `wthkddeleylijmonclxg` y CostproE2E `lguovmvrozxgssupkwpf`) — ambas
**idénticas**; (c) sonda de contexto para separar cláusulas ejecutables de comentarios.

### 2.1 Cifras verificadas

| Métrica | Valor | Fuente |
|---|---:|---|
| Cláusulas `ERRCODE = 'PTxxx'` en archivos de migración (histórico total) | **151** | estático |
| Funciones vigentes (post-supersede/post-DROP) en migraciones | 459 | estático |
| **Funciones VIVAS con ERRCODE PTxxx ejecutable (ambas BD)** | **5** | pg_proc real |
| **Cláusulas PTxxx ACTIVAS (ambas BD)** | **26** | pg_proc real |
| Menciones PTxxx no ejecutables (comentarios en cuerpos vivos) | 10 | sonda contexto |
| Usos introducidos después de PILOT-009 | **0** | estático (última definición PTxxx = 20261201130000, pre-PILOT-009) |
| Funciones de plataforma con «PT» (fuera de alcance, esquema `storage` de Supabase) | 1 (`storage.can_insert_object`, PT200) | sonda amplia |

**Reconciliación con la referencia histórica «147»:** las 151 cláusulas de archivos
incluyen definiciones **superseded** (migraciones antiguas cuyo `CREATE OR REPLACE` fue
reemplazado después) y las 3 de `update_transaction_taxes` corregidas por `20261208000100`
(PILOT-009). Del total histórico, solo **26 cláusulas en 5 funciones** permanecen
**activas** en el esquema vigente de producción y de la BD aislada (verificadas idénticas
por `pg_proc`). El resto (125) son: definiciones históricas reemplazadas por migraciones
posteriores, o la corrección ya aplicada. Ninguna función nueva con PTxxx se introdujo
después de PILOT-009.

### 2.2 Inventario de las 26 cláusulas activas

**Lote F1 — Ajuste de totales y pagos (finanzas, mayor riesgo):**

| ID | SQLSTATE | Función | Migración vigente | Condición → mensaje | Consumidores | HTTP hoy | Contrato consumidor |
|---|---|---|---|---|---|---|---|
| F1-01 | PT014 | `adjust_total_amount` | 20261005130000 | sin sesión → `ERR_UNAUTHENTICATED` | PostgREST directo (EXECUTE: `authenticated`, `costpro_transaction_adjuster`); sin llamadores TS | **502** | mensaje ERR_* esperable por cualquier cliente REST |
| F1-02 | PT015 | `adjust_total_amount` | 20261005130000 | no-admin → `ERR_UNAUTHORIZED` | ídem | **502** | ídem |
| F1-03 | PT013 | `adjust_total_amount` | 20261005130000 | motivo vacío → `ERR_REASON_REQUIRED` | ídem | **502** | ídem |
| F1-04 | PT012 | `adjust_total_amount` | 20261005130000 | total inválido → `ERR_INVALID_TOTAL` | ídem | **502** | ídem |
| F1-05 | PT016 | `adjust_total_amount` | 20261005130000 | transacción inexistente → `ERR_TRANSACTION_NOT_FOUND` | ídem | **502** | ídem |
| F1-06 | PT002 | `adjust_total_amount` | 20261005130000 | total < pagos → `ERR_TOTAL_BELOW_PAYMENTS` | ídem | **502** | ídem (regla PT002, espejo de la saneada `update_transaction_taxes`) |
| F1-07 | PT015 | `regularize_sale_payment` | 20261120210000 | no-admin → `ERR_UNAUTHORIZED` (×3 ramas) | PostgREST vía service_role (rutas servidoras potenciales); sin llamadores TS activos | **502** | mensaje ERR_* |
| F1-08 | PT013 | `regularize_sale_payment` | 20261120210000 | motivo vacío → `ERR_REASON_REQUIRED` | ídem | **502** | ídem |
| F1-09 | PT014 | `regularize_sale_payment` | 20261120210000 | sin llave idempotente → `ERR_IDEMPOTENCY_KEY_REQUIRED` | ídem | **502** | ídem |
| F1-10 | PT016 | `regularize_sale_payment` | 20261120210000 | transacción inexistente → `ERR_TRANSACTION_NOT_FOUND` | ídem | **502** | ídem |
| F1-11 | PT012 | `regularize_sale_payment` | 20261120210000 | importes inválidos → `ERR_INVALID_AMOUNTS` | ídem | **502** | ídem |
| F1-12 | PT011 | `regularize_sale_payment` | 20261120210000 | Σ pagos ≠ total → `ERR_PAYMENT_INVARIANT_VIOLATED` | ídem | **502** | ídem |

(`regularize_sale_payment` tiene 8 cláusulas: PT015 aparece en 3 ramas; el desglose
anterior agrupa por condición — ver matriz §4 para el conteo exacto por cláusula.)

**Lote F2 — Triggers de invariantes contables (integridad de dinero):**

| ID | SQLSTATE | Función (trigger) | Migración vigente | Condición → mensaje | Dispara en | HTTP hoy |
|---|---|---|---|---|---|---|
| F2-01 | PT008 | `protect_transactions_total_amount` (trigger `transactions`) | 20260812000001 | UPDATE directo de `total_amount` → `ERR_TOTAL_AMOUNT_IMMUTABLE` | cualquier UPDATE de `transactions` vía PostgREST | **502** |
| F2-02 | PT001 | `validate_payment_transactions_invariants` (trigger `payment_transactions`) | 20261120210000 | pago > total → `ERR_PAYMENT_EXCEEDS_TOTAL` | INSERT/UPDATE/DELETE `payment_transactions` | **502** |
| F2-03 | PT003 | ídem | 20261120210000 | tasa CUP ≠ 1 → `ERR_PAYMENT_CUP_RATE_MUST_BE_1` | ídem | **502** |
| F2-04 | PT004 | ídem | 20261120210000 | tasa extranjera ≤ 1 → `ERR_PAYMENT_FOREIGN_RATE_MUST_EXCEED_1` | ídem | **502** |
| F2-05 | PT005 | ídem | 20261120210000 | zelle en CUP → `ERR_ZELLE_NOT_FOR_CUP` | ídem | **502** |
| F2-06 | PT006 | ídem | 20261120210000 | múltiples tasas → `ERR_MULTIPLE_EXCHANGE_RATES` | ídem | **502** |
| F2-07 | PT007 | ídem | 20261120210000 | DELETE de pago → `ERR_PAYMENT_DELETE_FORBIDDEN` | DELETE `payment_transactions` | **502** |

**Lote F3 — Ventas POS (`create_sale_v2`):**

| ID | SQLSTATE | Función | Migración vigente | Condición → mensaje | Consumidores | HTTP hoy |
|---|---|---|---|---|---|---|
| F3-01 | PT009 | `create_sale_v2` | 20261201130000 | zelle sin tasa → `ERR_ZELLE_REQUIRES_RATE` | `/api/pos/checkout` (service_role), `/api/sync/batch` (sesión), e2e `security.spec.ts` | **502** |
| F3-02 | PT009 | `create_sale_v2` | 20261201130000 | ídem (2.ª rama) | ídem | **502** |
| F3-03 | PT004 | `create_sale_v2` | 20261201130000 | moneda inválida → `ERR_INVALID_CURRENCY` | ídem | **502** |
| F3-04 | PT004 | `create_sale_v2` | 20261201130000 | ídem (2.ª rama) | ídem | **502** |
| F3-05 | PT011 | `create_sale_v2` | 20261201130000 | Σ pagos ≠ total → `ERR_PAYMENT_INVARIANT_VIOLATED` | ídem | **502** |

**Nota de semántica por función (misión §4):** el mismo SQLSTATE significa cosas distintas
según la función — PT014 = `ERR_UNAUTHENTICATED` en `adjust_total_amount` pero
`ERR_IDEMPOTENCY_KEY_REQUIRED` en `regularize_sale_payment`; PT004 = `ERR_INVALID_CURRENCY`
en `create_sale_v2` pero `ERR_PAYMENT_FOREIGN_RATE_MUST_EXCEED_1` en el trigger; PT011
aparece en tres funciones. La unidad de remediación es la **cláusula RAISE**, no el código.
Los PTxxx son meras etiquetas de clase internas sin consumidor externo (verificado: cero
referencias TS al SQLSTATE — §2.3).

### 2.3 Verificación de ausencia de dependencias del SQLSTATE

- Cero referencias al SQLSTATE `PTxxx` como contrato en `src/`, `e2e/` (grep completo):
  las apariciones son comentarios que citan la **regla de negocio** («PT007», «PT002»,
  «PT011») o tests de migraciones históricas que leen **archivos antiguos** (que esta
  misión NO toca).
- El clasificador frontend/offline `src/lib/sync/error-classification.ts` extrae el código
  de negocio del **texto del mensaje** (`extractErrorCode` → `/\bERR_[A-Z0-9_]+\b/`), no
  del SQLSTATE.
- Las rutas servidoras (`/api/pos/checkout`, `/api/sync/batch`, `/api/transactions/[id]/taxes`,
  `/api/payments/[id]`) traducen `msg.includes('ERR_…')` → HTTP — el SQLSTATE no participa.
- `e2e/security.spec.ts` espera `ERR_UNAUTHORIZED` con **HTTP 400** para el camino
  `create_sale_v2` P0001 (hoy vigente y no afectado: esa rama ya viaja sin ERRCODE custom).

### 2.4 Menciones no ejecutables conservadas (sin acción)

10 menciones PTxxx en **comentarios** de cuerpos vivos (`create_sale_v2` ×3,
`reverse_devolution` ×1, `update_transaction_taxes` ×4 — función ya saneada en PILOT-009 —
y `validate_payment_transactions_invariants` ×2). Son documentación de reglas de negocio;
no producen SQLSTATE y **se conservan intactas**. `storage.can_insert_object` (PT200)
pertenece a la plataforma Supabase (esquema `storage`) — fuera de alcance, intocable.

## 3. Clasificación por comportamiento (FASE B)

| Clase | Cláusulas | Ejemplos |
|---|---:|---|
| 1. Validación de negocio | PT012, PT013, PT004(CS), PT009, PT003, PT005, PT006 | `ERR_INVALID_TOTAL`, `ERR_REASON_REQUIRED`, `ERR_INVALID_CURRENCY` |
| 2. Autorización | PT015, PT014(ATA) | `ERR_UNAUTHORIZED`, `ERR_UNAUTHENTICATED` |
| 3. Aislamiento multitienda | 0 (verificado: ninguna cláusula PTxxx) | — |
| 4. Conflicto de estado | PT008, PT007 | `ERR_TOTAL_AMOUNT_IMMUTABLE`, `ERR_PAYMENT_DELETE_FORBIDDEN` |
| 5. Recurso inexistente | PT016 | `ERR_TRANSACTION_NOT_FOUND` |
| 6. Duplicados/idempotencia | PT014(RSP) | `ERR_IDEMPOTENCY_KEY_REQUIRED` |
| 7. Integridad de datos | PT002, PT011, PT001 | `ERR_TOTAL_BELOW_PAYMENTS`, `ERR_PAYMENT_INVARIANT_VIOLATED`, `ERR_PAYMENT_EXCEEDS_TOTAL` |
| 8. Errores internos | 0 | — |
| 9. Excepciones que no llegan a PostgREST | 0 activas (las 151−26 históricas están superseded o corregidas) | — |
| 10. Sin modificación | 10 menciones en comentarios + `storage.can_insert_object` | — |

**Incompatibilidad real con PostgREST:** las 26 cláusulas activas — todas producen 502
demostrado (mecanismo único: SQLSTATE custom no registrado; reproducido en P1/P3 y en el
experimento PILOT-009). No hay PTxxx «benigno»: cualquier ejecución de la rama colapsa la
respuesta.

## 4. Decisión de remediación (FASE C — resumen; matriz completa en la WORKLOG de lote)

**Alternativa elegida para las 26 cláusulas: retirar la cláusula `USING ERRCODE = 'PTxxx'`
dejando la excepción en `P0001` (raise_exception)** — patrón exacto ya certificado en
producción por la migración `20261208000100` (PILOT-009) para `update_transaction_taxes`.

Justificación frente a SQLSTATE estándar específicos (p. ej. `42501`, `P0002`, `23514`):

1. **Contrato:** el código de negocio viaja en el **mensaje** (`ERR_*`) y todos los
   consumidores (rutas, clasificador sync, E2E) lo extraen del texto. Con `P0001` el
   mensaje se preserva byte a byte; con `42501` PostgREST sustituye el mensaje por
   «permission denied…» y **se perdería el código de negocio** en llamadas RPC directas
   (evidencia P2). Con `P0002`/`23514` el mensaje se conserva pero cambia el HTTP
   observado (400→404/otro) sin consumidor que lo exija — superficie nueva a certificar
   sin beneficio contractual.
2. **Precedente certificado:** `20261208000100` demostró en producción que P0001+mensaje
   produce 400 limpio y las rutas remapean a 403/404/409/422 con el código preservado.
3. **HTTP correcto por capa:** el estado HTTP preciso lo aporta la **ruta servidora**
   (p. ej. `ERR_TRANSACTION_NOT_FOUND`→404, `ERR_TOTAL_BELOW_PAYMENTS`→422 en
   `/api/transactions/[id]/taxes`), no el SQLSTATE — separación de responsabilidades que
   la misión pide conservar (envelope estable: `{code: "P0001", message: "ERR_…"}` de
   PostgREST + `{error: "ERR_…", message: humano}` de la ruta).
4. **Invariante de seguridad:** ningún error de permisos se convierte en validación — el
   mensaje `ERR_UNAUTHORIZED` se mantiene y cada ruta lo mapea a 403.

**Migraciones planeadas (lotes pequeños, aditivas, reproducibles):**

| Lote | Migración | Funciones | Cláusulas |
|---|---|---|---:|
| F1 | `20261209010000` | `adjust_total_amount` + `regularize_sale_payment` (+ ACL espejo idempotente) | 14 |
| F2 | `20261209010100` | `validate_payment_transactions_invariants` + `protect_transactions_total_amount` (+ ACL espejo) | 7 |
| F3 | `20261209010200` | `create_sale_v2` (+ ACL espejo) | 5 |

Cada redefinición usa la definición **VIGENTE** (verificada contra el cuerpo vivo de
ambas BD antes de escribir la migración) retirando **exclusivamente** las cláusulas
`USING ERRCODE = 'PTxxx'`. Mensajes, invariantes, auditoría, locks, idempotencia y
semántica quedan intactos. Los archivos de migración históricos NO se modifican
(inmutabilidad del manifiesto de replay).

## 5. Evidencias

- `evidence/inventario-fase-a.json` — análisis estático (668 migraciones, 151 históricas, 5 vigentes, 26 activas).
- `evidence/sonda-bd-reales.json` — pg_proc producción (5 funciones / 26 cláusulas + ACL).
- `evidence/sonda-e2e-funciones.json` — pg_proc E2E (idéntico).
- `evidence/sonda-amplia-esquemas.json` — barrido todos los esquemas (incl. `storage.can_insert_object` fuera de alcance).
- `evidence/contexto-menciones-*.json` — separación ERRCODE ejecutable (26) vs comentario (10).
- `evidence/sonda-http-prefijo-antes.json` — experimento P1–P4 (502 reproducible + controles limpios).
- `evidence/verificacion-post11g-funciones-prod.json` — **cierre ADNEGOCIO-ARCH-GLOBAL-001 (2026-12-10):** verificación post-§11g de las 5 funciones en producción (pg_proc read-only): 0 cláusulas PTxxx ejecutables, mensajes ERR_* preservados (6+8+6+1+39), SD/search_path/ACL intactos, firma `create_sale_v2` = /36 productiva.
- `evidence/sonda-http-post-fix-prod.json` — **cierre:** sonda HTTP post-fix NO destructiva en producción (réplica P3: `regularize_sale_payment` vía service_role con transaction_id inexistente): **HTTP 400 `P0001` / `ERR_UNAUTHORIZED`** (antes: 502).

## 6. Hallazgos forenses de la misión

### D1 — PT001 (`ERR_PAYMENT_EXCEEDS_TOTAL`) es código muerto en INSERT (PREEXISTENTE)

El chequeo de la rama PT001 del trigger `validate_payment_transactions_invariants`
compara `v_sum_payments + NEW.amount_cup > v_total_amount + 0.01`, pero
`amount_cup` es una **columna GENERADA** y PostgreSQL lee **NULL** en
`NEW.<columna_generada>` dentro de triggers BEFORE (comportamiento documentado;
verificado con experimento controlado en la BD aislada: tabla temporal con
columna generada + trigger BEFORE → `NEW.cup = NULL`). Resultado: la comparación
evalúa NULL y el invariante **nunca dispara en INSERT** — la protección contra
«pago > total» por INSERT directo está muerta DESDE EL ORIGEN del trigger
(20260812000001 / re-normalización 20261120210000), independiente del SQLSTATE
PTxxx. Las demás ramas del trigger (PT003/PT004/PT005/PT006/PT007) usan columnas
regulares y SÍ operan (demostrado en E2E PTX-003/004/005). La defensa real
contra sobrepago vive en `create_sale_v2` (validaciones internas P0001 previas
al INSERT) y en las rutas servidoras.

**Decisión de alcance:** NO se corrige en esta misión — cambiar la comparación a
`NEW.amount * NEW.exchange_rate` ALTERARÍA el comportamiento de negocio
(rechazaría INSERTs que hoy pasan), fuera del alcance PTxxx-001. Documentado
como riesgo residual con recomendación de misión dedicada + regresión específica.

### D2 — Colisión con la misión paralela R-08 (CICLO-DIARIO-RISK-LOOP)

Mientras esta misión estaba en curso (2026-12-09), la rama WIP paralela
`fix/risk-08-20261209` (NO fusionada a main al cierre de esta misión) creó la
migración `20261209120000_cp_pos002_payment_distribution_reconciliation.sql`
(POS-002/R-08: reconciliación server-side distribuciones↔componentes, bloque
§13.8) que **re-emite `create_sale_v2` verbatim conservando las 5 cláusulas
`USING ERRCODE = 'PTxxx'`** (PT009×2 — una de ellas en la rama NUEVA §13.9 con
`v_server_rate`—, PT004×2, PT011×1) y fue **aplicada fuera de banda a la BD
aislada E2E** (sin registro en `e2e_infra.e2e_migrations_replay_state`),
sobrescribiendo la corrección F3 de esta misión (hallazgo reproducido: 502 de
nuevo en la batería PTX-006).

**Resolución aplicada:**
1. Corrección out-of-band en E2E (creación/reemplazo sobre el cuerpo vivo R-08
   retirando EXCLUSIVAMENTE las 5 cláusulas ERRCODE — bloque §13.8 preservado
   byte a byte; evidencia `evidence/e2e-hotfix-create_sale_v2.sql`). Batería
   E2E PTX-001..006 → 6/6 PASS tras la corrección.
2. **Guard CI permanente** (test `ptxxx-001-saneamiento-migration.test.ts`):
   ninguna migración con timestamp ≥ 20261208000000 puede contener
   `ERRCODE = 'PTxxx'` — al fusionar R-08 tal como está, el gate FALLA y
   bloquea la re-introducción del 502.
3. **Requisito de coordinación declarado:** la rama R-08 NO debe fusionarse a
   main sin retirar sus 5 cláusulas ERRCODE (patrón 20261208000100) — si su
   misión se aprueba, la re-emisión debe partir del cuerpo saneado.

**Re-verificación en el cierre (ADNEGOCIO-ARCH-GLOBAL-001, 2026-12-10):** la rama sigue en remoto (HEAD `23ac43e98`, actualizada 2026-12-09T14:26Z) **sin PR abierto ni cerrado** (verificado vía GitHub API: 0 PRs con head `fix/risk-08-20261209`); main sigue limpio de PTxxx y el **guard CI permanente** (test `ptxxx-001-saneamiento-migration.test.ts`, línea `FINDING_DATE = '20261208000000'`) bloquearía su fusión tal como está. La coordinación pendiente permanece: si R-08 se aprueba, su re-emisión de `create_sale_v2` debe partir del cuerpo saneado (sin las 5 cláusulas ERRCODE).

## 7. Estado

- [x] FASE A — Inventario forense completo (este documento).
- [x] FASE B — Clasificación + experimento controlado.
- [x] FASE C — Matriz de remediación por cláusula (por lote).
- [x] FASE D — Implementación por lotes F1/F2/F3 (+ guard CI).
- [x] FASE E — Contratos HTTP verificados por RPC (antes/después; E2E PTX-001..006).
- [x] FASE F — Revalidación de seguridad: tests de contrato estáticos **23/23** pre-merge (SD/search_path/espejos ACL/actor/auditoría por función — `src/__tests__/migrations/ptxxx-001-saneamiento-migration.test.ts`, CI del SHA `e782f8d41`) + **verificación post-§11g en producción** (2026-12-10, evidencia `verificacion-post11g-funciones-prod.json`): SD true en las 3 RPC (los 2 triggers SD false como el original), `search_path = public` en las 5, ACL espejo exactas (`adjust_total_amount` = [costpro_transaction_adjuster, authenticated]; `regularize_sale_payment` = [costpro_transaction_adjuster, service_role]; `create_sale_v2` = [postgres, authenticated, service_role]), actor `app_actor_uid` y auditoría `audit_logs` en los cuerpos vivos.
- [x] FASE G — Aplicada en E2E (replay 256/256, manifiesto `efb3cabd63`, --check MATCH, sesión 2) y en **PRODUCCIÓN vía §11g CP-INFRA-019** (2026-12-09 16:10–16:11 UTC): ledger filas **98/99/100** (`20261209010000` sha `f1ca8513…`, `20261209010100` sha `ff03b93e…`, `20261209010200` sha `48fb3509…`, mechanism `owner_authorized_management_api`, status applied) — fila 100 documenta la **variante productiva /36** de `create_sale_v2` (sin `p_transfer_pending`; CxC `20261201130000` pendiente de su propia compuerta §11g). Surface re-certificado post-§11g: re-export desde LIVE = **236 funciones**, verificación de cierre 2026-12-10 (re-export fresco idéntico byte a byte; `security-contract-test-static.cjs` = 236 funciones, 235/236 representadas, 0 divergencias bloqueantes) y entradas temporales `adjust_total_amount/3` + `regularize_sale_payment/10` del allowlist RETIRADAS.
- [x] FASE H — Regresión global + métricas: CI del SHA de merge `450eb1017` = **8/8 checks success** (UI Supabase Direct Access Gate, Allowlist Review, TypeScript Security Checks, SQL Static Checks, Unit & Integration Tests, SQL DB Security Checks, Security Audit, TypeCheck+Lint+Unit+Build); SHA final `e11b5257e` = 3/3 success; suite E2E aislada **148/148** + batería PTX-001..006 **6/6** + net-zero PASS (sesión 2, citado en commit `9c8a5594c`); tests estáticos 23/23. Métricas finales: **26/26 cláusulas PTxxx retiradas de las 5 funciones vivas en producción** (0 restantes — verificación pg_proc 2026-12-10), 10 menciones en comentarios conservadas, 0 usos nuevos post-PILOT-009, contrato HTTP 502→400 `P0001` demostrado en producción.

### 7.1 Certificación de cierre (ADNEGOCIO-ARCH-GLOBAL-001, 2026-12-10)

| Aspecto | Estado | Evidencia |
|---|---|---|
| Implementación fusionada | **SÍ** | PR #1811 merge `450eb1017` (2026-12-09T16:07:20Z), 6 commits en main |
| Migraciones aplicadas (prod) | **SÍ** | ledger filas 98/99/100, applied_at 2026-12-09 16:10–16:11 UTC |
| Ledger verificado | **SÍ** | shas `f1ca8513`/`ff03b93e`/`48fb3509` corresponden a los 3 archivos de main |
| Contratos HTTP comprobados | **SÍ** | antes 502 (`sonda-http-prefijo-antes.json`) → después 400 `P0001` ERR_* (`sonda-http-post-fix-prod.json`, producción) + E2E PTX 6/6 |
| Seguridad revalidada | **SÍ** | tests 23/23 + verificación post-§11g prod (SD/search_path/ACL/actor) |
| Regresión ejecutada | **SÍ** | CI merge SHA 8/8 + E2E 148/148 + PTX 6/6 |
| Re-certificación surface | **SÍ** | re-export 236 funcs, 0 divergencias bloqueantes, entradas allowlist retiradas (este PR de cierre) |
| Guard CI anti-regresión | **SÍ** | test permanente ≥20261208000000 sin PTxxx (verificado en main) |
| Estado CI (main HEAD) | **SÍ** | `e11b5257e` 3/3 success |
| Despliegue Vercel | **INFORMACIÓN** | commit `e11b5257e` re-disparó deploy; build fallido previo por flake conocido Turbopack/PostCSS (sin cambios del PR en `globals.css`; build CI del mismo SHA PASS). No es bloqueante del cierre (fuera de criterio de esta auditoría) |
| Residuales documentados | **SÍ** | D1 (PT001 código muerto — riesgo residual, misión dedicada pendiente), D2 (R-08 sin PR, guard activo), CxC `20261201130000` pendiente de §11g (drift /36↔/37 declarado en allowlist) |
