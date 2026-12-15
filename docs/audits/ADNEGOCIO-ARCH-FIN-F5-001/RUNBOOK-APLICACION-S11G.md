# RUNBOOK — Aplicación gobernada §11g del plan F5 (definitivo)

**Misión:** ADNEGOCIO-F5-S11G-PRODUCTION-SAFETY-GATE-001 (puerta de seguridad) · **Fecha:** 2026-12-14
**Fuente de verdad del plan:** `docs/audits/ADNEGOCIO-ARCH-FIN-F5-001/PRODUCTION-PREFLIGHT.md` §7 (PRE/POST por paso) y §10 (dictamen GO/NO-GO que habilita este runbook).
**Producción:** `wthkddeleylijmonclxg` — TODA escritura requiere autorización expresa del propietario por tanda. Este documento es procedimiento, no autorización.

---

## 0. Reglas innegociables

1. **FAC-0009 no se toca:** las dos recepciones históricas (`d5f3a77b…` Tienda Pueblo `FAC-0009` + `55ed12df…` Juan Carlos `Fac-0009`, tienda `5e6fe821…`) son legítimas. Ningún paso las borra, fusiona, anula, renombra ni modifica. Ningún procedimiento de recuperación puede exigirlo.
2. **La migración histórica `20261208120000` NO se ejecuta literalmente en producción** (supersede §11g; su guard sin proveedor abortaría por diseño sobre FAC-0009). El paso de receipts es la correctiva `20261213120000` (A2) + la constraint `20261214150000` (A2b).
3. **Orden de tandas: A → B → C.** Dentro de A: A1 → A2 → A2b → A3 → A4 (mismo paso lógico receipts A2/A2b consecutivos). Dentro de C: **CxC (B) → R-08 (C1) → R-09 (C2) — nunca alterar este orden** (riesgo de overload documentado §6 del expediente).
4. **Atomicidad del canal (verificada empíricamente, §10.2):** el mecanismo §11g envía el archivo COMPLETO en una sola llamada a la Management API → transacción implícita única; cualquier fallo intermedio revierte TODO. **Nunca ejecutar una migración §11g sentencia a sentencia.** Envoltura defensiva recomendada: `BEGIN;\n<archivo>\nCOMMIT;` (verificada P4).
5. **A2 no tiene rollback productivo seguro** — su recuperación post-commit es exclusivamente forward-fix (§10.3). Todo lo demás tiene reversión quirúrgica documentada (§7.5).
6. Cada paso: **PRE → aplicación → POST → fila de ledger**. El PRE que falla detiene el paso ANTES de ejecutar nada. Un POST que falla activa el procedimiento de recuperación del paso; no se reintenta a ciegas.

## 0b. Precondiciones globales (una vez, antes de la tanda A)

- [ ] **P1. Respaldo verificable** de producción (procedimiento del propietario: volcado lógico + cifrado). Guardar identificador/SHA del respaldo como evidencia §11g.
- [ ] **P2. PRE global snapshot** (READ-ONLY): conteos de `fin_entries`/`fin_movements`, `transactions`, `payment_transactions` (ref_type='sale'), `receipts` con reference_doc, clientes locales activos, firma/cuerpo de `create_sale_v2`, `fin_rule_versions` VENTA. Archivar como evidencia PRE. (Referencia viva 2026-12-14 — §10.6 del expediente: 4.583/15.416/1.072/1.134/109/1; firma /36.)
- [ ] **P3. Re-sincronización de CostproE2E** por el apilador canónico (`reset-remote-e2e-db.mjs --apply-replay`, una a una, parada en primer error) → `verify-e2e-fidelity.mjs --mode=full` **7/7** + suite de regresión de la aislada + higiene net delta 0. (La declaración R-21 que bloqueaba el FULL ya está corregida — §10.5.)
- [ ] **P4. Ventana quieta:** sin PRs abiertos que toquen migraciones; sin tráfico de escritura relevante (para la tanda B: ventana de mantenimiento).
- [ ] **P5. Confirmar en el PRE inmediato** los conteos de conflicto (claves final receipts / ci clientes) — los datos vivos pueden cambiar (§9-1).

## 0c. Mecánica común por paso

```bash
# PRE (READ-ONLY, con guard):
ALLOW_PROD=read-only node <script-pre-del-paso>        # o consulta puntual vía patrón runSql

# APLICACIÓN (UNA SOLA VEZ — transaccional; archivo COMPLETO en UNA llamada):
ALLOW_PROD=read-only ALLOW_PROD_WRITE=I_UNDERSTAND \
  node scripts/apply-migration.mjs supabase/migrations/<archivo>.sql --target prod --confirm-prod
# (Patrón §11g verificado: scripts/apply-migration.mjs y archsec-*-apply-prod.mjs;
#  para CxC/R-08/R-09 usar el script dedicado del paso con su PRE fail-closed.)

# POST (READ-ONLY): sondas del paso — ver tabla por paso abajo.
# LEDGER (§11g, solo-adición, idempotente): INSERT con version/file/sha256/
#  mechanism='owner_authorized_management_api (§11g)'/evidence/applied_by='owner_authorized:<tanda>'/status='applied'.
# NOTIFY pgrst ya lo emite la propia migración; si el paso se aplicó por script dedicado,
#  el script hace el reload canónico.
```

**Registro del ledger por paso** — filas esperadas al cierre (9 nuevas):

| Paso | version | notes (resumen) |
|---|---|---|
| A1 | `20261201120000` | vales — RPC aditiva |
| A2 | `20261213120000` | correctiva R-07 — **supersede §11g de la aplicación productiva de `20261208120000` (histórica intacta en el stream/replay; nunca ejecutada literalmente)** |
| A2b | `20261214150000` | constraint proveedor con factura — protección de capa de datos (ADNEGOCIO-F5-S11G-PRODUCTION-SAFETY-GATE-001) |
| A3 | `20261212130000` | R-16 dedup clientes |
| A4 | `20261212200000` | R-19 clerk price lock |
| B | `20261201130000` | CxC — backfill + firma /37 (ventana de mantenimiento) |
| C1 | `20261209120000` | R-08 — §13.8 sobre /37 |
| C2 | `20261211130000` | R-09 — §13.8b conservando §13.8 |

*(La 9ª fila nueva al cierre del plan corresponde a `20261213140000` R-21 si su misión decide aplicarla en la misma ventana — fuera del alcance de este runbook.)*

> **Nota posterior (2026-12-14):** la misión propia de R-21 (ADNEGOCIO-R21-LOT1-PRODUCTION-ROLLOUT-001) aplicó y verificó `20261213140000` en producción por este mismo canal (aplicador `s11g-apply-step.mjs` paso `r21`, PRE fail-closed 5/5 → UNA llamada transaccional → POST 8/8), registrando la fila **113** del ledger. Ver `docs/audits/R-21-SEC002-AUTH-PRIMITIVE-LOT1-20261213/` §6-§7, `worklog/14122026-r21-lot1-production-rollout.md` y `audit-evidence/r21-lot1-rollout-20261215/`.

---

## 1. Tanda A — capa de datos aditiva (A1 → A2 → A2b → A3 → A4)

### A1 — Vales `20261201120000`
- **PRE:** `update_vale_salida_pending` ausente (pg_proc=0); 0 `issue_slips` en `pending`.
- **POST:** función presente con 1 overload `(uuid,jsonb,uuid,text,uuid)`; `has_function_privilege('anon', …,'EXECUTE')` = f; `authenticated` = t. Prueba funcional de edición de vale pending **solo en E2E**.
- **Recuperación (segura):** `DROP FUNCTION public.update_vale_salida_pending(uuid, jsonb, uuid, text, uuid);` — cero datos.

### A2 — Receipts correctiva `20261213120000` ⚠️ paso sin rollback productivo
- **PRE:** B1 (`idx_receipts_store_reference_doc`) vivo; `normalize_invoice_key`/`normalize_supplier_key` ausentes; índice final ausente; **colisiones bajo clave final = 0 grupos** (si > 0 → DETENER: datos nuevos que colisionan; resolver por gobernanza, nunca borrando); par FAC-0009 presente e intacto (snapshot como evidencia PRE).
- **POST (7 sondas internas fail-closed + verificación):** B1 y R-07 retirados (0 en pg_indexes); `idx_receipts_store_supplier_invoice_normalized` presente (1) UNIQUE; ambas funciones IMMUTABLE (provolatile='i'); `register_reception` firma /11 ÚNICA (0 overloads) con precheck `normalize_supplier_key(p_supplier)`; ACL authenticated=t anon=f; par FAC-0009 **byte a byte intacto** (re-snapshot POST == PRE); batería de referencia 31/31 ya ejecutada en E2E.
- **Recuperación:** exclusivamente **forward-fix §10.3** (re-aplicar correctiva / migración nueva por el stream / `DROP INDEX` final temporal SIN recrear índices antiguos). **Prohibido:** restaurar B1/R-07 (exigiría tocar FAC-0009); respaldo completo solo como último recurso del propietario.

### A2b — Receipts constraint `20261214150000`
- **PRE:** constraint ausente; **0 filas violadoras** (factura con contenido y `btrim(COALESCE(supplier,''))=''` → si > 0 → DETENER: el ADD CONSTRAINT abortará; resolver por gobernanza).
- **POST:** `receipts_supplier_required_with_invoice` presente y `convalidated=t`; (control) INSERT directo NULL/''/'   ' con factura → 23514; INSERT válido → OK; sin factura sin proveedor → OK.
- **Recuperación (segura):** `ALTER TABLE public.receipts DROP CONSTRAINT IF EXISTS receipts_supplier_required_with_invoice;` — cero datos (DOWN documentado del archivo).

### A3 — R-16 `20261212130000`
- **PRE:** `normalize_customer_ci` ausente; colisiones por ci normalizada (locales activos, master_party_id NULL) = 0 grupos.
- **POST:** funciones presentes; `idx_customers_store_ci_local` UNIQUE parcial presente; `idx_customers_store_name_norm_active` presente; batería 13/13 ya ejecutada en E2E.
- **Recuperación (segura):** DROP de índices + funciones normalize — cero datos.

### A4 — R-19 `20261212200000`
- **PRE:** `catalog_guard_clerk_price_lock` ausente; triggers ausentes (pg_trigger=0).
- **POST:** función presente; triggers `trg_products_clerk_price_lock`/`trg_product_variants_clerk_price_lock` BEFORE UPDATE vivos; `create_sale_v2` intacto; batería 29/29 ya ejecutada en E2E.
- **Recuperación (segura):** `DROP TRIGGER` en ambas tablas + `DROP FUNCTION catalog_guard_clerk_price_lock();` — cero datos.

## 2. Tanda B — CxC `20261201130000` (paso aislado, el más delicado)

- **PRE (fail-closed):** firma viva = **/36** (`pg_get_function_identity_arguments` con 36 args); `payment_status`/`paid_amount` ausentes de `transactions`; `fin_rule_versions` VENTA sin v-cxc; snapshot contable PRE (P2) archivado.
- **Aplicación:** archivo completo en UNA llamada (transaccional). Volumetría esperada del backfill: 1.072 transacciones marcadas `paid` (históricas I1b); `register_sale_receivable_payment` presente; regla VENTA v2 (v-cxc/v-pay-cxc) insertada.
- **POST (obligatorios, §7.2):** (1) columnas presentes con CHECK; backfill verificado (1.072/1.072 `paid`); muestra de `paid_amount` reconciliada contra Σ payment_transactions; (2) `create_sale_v2` = **/37** con `p_transfer_pending` y **0 overloads**; (3) `fin_compute_metrics` con `cob_pendiente_cup`; `update_payment_status` con rama `'sale'`; (4) regla VENTA v2 activa; (5) **integridad contable:** conteos `fin_entries`/`fin_movements` sin cambios netos inesperados; venta de control **en E2E** verificando imputación ACT_CXC; (6) humo productivo read-only (reporte financiero sin error).
- **Recuperación:** backfill idempotente (re-ejecutable si falló a mitad — la transacción del archivo ya revierte); DDL `CREATE OR REPLACE`/`ADD COLUMN IF NOT EXISTS`. **No** revertir quirúrgicamente columnas/regla sin análisis contable; reversión completa = respaldo (decisión del propietario).

## 3. Tanda C — re-emisiones de `create_sale_v2` (C1 → C2, orden estricto)

### C1 — R-08 `20261209120000`
- **PRE (fail-closed):** firma viva = **/37** (si /36 → CxC NO aplicada → **DETENER**, no aplicar R-08); guard §13.8 ausente.
- **POST:** `create_sale_v2` /37 única con `ERR_PAYMENT_DISTRIBUTION_MISMATCH` ANTES de escrituras; ACL espejo sin ampliación; batería 10/10 en E2E.
- **Recuperación (segura):** re-emitir `create_sale_v2` desde el cuerpo inmediatamente anterior del stream (misma firma /37) — cero datos.

### C2 — R-09 `20261211130000`
- **PRE (fail-closed):** §13.8 presente (de C1); §13.8b ausente.
- **POST:** /37 única con AMBOS guards (§13.8 + §13.8b `ERR_COMPONENT_TRANSFER_REFERENCE_REQUIRED`); batería 11/11 en E2E.
- **Recuperación (segura):** igual que C1.

## 4. Cierre y certificación (después de C2)

1. Ledger: 8 filas nuevas (A1/A2/A2b/A3/A4/B/C1/C2) + re-chequeo de fila 85 intacta; nota de supersede en la fila de A2 (§7.4-6).
2. Reconciliación de firmas: `create_sale_v2` producción == stream (/37 + ambos guards) → retirar el drift del `ci-gate-allowlist.json` en el PR correspondiente.
3. Re-export del contract-surface (patrón PTXXX-001) + gates estáticos.
4. Verificación E2E completa contra la aislada re-sincronizada + `verify-e2e-fidelity.mjs --mode=full` **7/7** (con las divergencias desapareciendo a medida que producción alcanza al stream).
5. Sondas read-only POST en producción archivadas como evidencia §11g.
6. Estado de riesgos: R-07 (por la correctiva A2), R-08, R-09, R-16 y R-19 pasan **SOLVED → VERIFIED** en PR documental de cierre separado (MD+JSON mismo commit) SOLO con la aplicación y verificación completas.

## 5. Condiciones de parada (fail-closed globales)

| Situación | Acción |
|---|---|
| PRE de cualquier paso falla | No aplicar ese paso; documentar; los pasos anteriores ya aplicados quedan válidos (cada uno es autónomo salvo B→C1→C2) |
| Guard fail-closed aborta la aplicación | Estado PRE intacto (atomicidad §10.2); documentar el error exacto; corregir causa y reintentar el MISMO paso (idempotentes) |
| POST falla | Activar recuperación del paso (quirúrgica o forward-fix §10.3); NO reintentar sin diagnóstico; documentar |
| Colisiones nuevas bajo clave final de A2 (>0 grupos) | DETENER A2: resolver por gobernanza (corregir la nueva fila, nunca borrar FAC-0009) |
| Firma viva ≠ /37 en PRE de C1 | DETENER: CxC (B) no aplicada — nunca aplicar R-08 sobre /36 |
| Cualquier procedimiento exige tocar FAC-0009 | Prohibido — escalar al propietario |

---

## 6. REGISTRO DE EJECUCIÓN — TANDA ÚNICA 2026-12-14 (ADNEGOCIO-F5-S11G-PRODUCTION-ROLLOUT-001)

> Sección añadida a posteriori como constancia de ejecución. Los procedimientos de las secciones 0-5 son la especificación previa y se conservan sin alterar.

**Autorización:** general condicionada del propietario (prompt de la misión): las migraciones del dictamen GO ejecutables sin aprobación adicional por tanda, bajo los controles íntegros de este runbook. Sin autorización para: cambiar reglas de negocio, tocar datos históricos legítimos, ejecutar migraciones fuera del dictamen (la histórica `20261208120000` NO; R-21 `20261213140000` NO) o improvisar rollbacks.

**Precondiciones (0b):** P1 respaldo verificable con **prueba de restauración real** (volcado lógico completo 13,5 MB + instancia aislada local PG 17.12, conteos idénticos; copia cifrada al propietario; + volcado fresco pre-B) · P2 auditoría READ-ONLY re-ejecutada (= §10.6 del expediente) · P3 re-sincronización canónica de CostproE2E (266/266) + fidelidad FULL 7/7 + suite E2E 252/252 + higiene net delta 0 · P4 ventana quieta (0 ventas 24 h; PR abierto #1841 sin migraciones) · P5 PRE inmediato fail-closed por paso.

**Aplicación (17:28-17:42 UTC):** los 8 pasos del orden prescrito A1 → A2 → A2b → A3 → A4 → B → C1 → C2, cada uno con PRE fail-closed → archivo completo en UNA llamada Management API (mecanismo §11g) → POST verificado en vivo → fila de ledger `owner_authorized_management_api (§11g)` (filas 104, 106-112). Sin fallos de aplicación; dos sondas POST del aplicador tuvieron errores PROPIOS del SQL del probe (no de la migración) y fueron verificadas manualmente y documentadas (§11.1 notas del expediente).

**Resultados clave:** FAC-0009 byte a byte intacto tras todas las tandas · backfill CxC 1.072/1.072 paid reconciliado 1.072/1.072 contra Σpagos · integridad contable sin cambios netos (fin_entries 4.583 / fin_movements 15.416) · firma `create_sale_v2` /37 única con ambos guards (§13.8+§13.8b) · fidelidad E2E FULL 7/7 con 682 idénticas (drift stream-ahead desaparecido) · surface re-exportado 238/238 · allowlist: retiro de `create_sale_v2/36` y `register_reception/11` · salud productiva 200 OK.

**Estado de riesgos:** R-07, R-08, R-09, R-16, R-19 → **VERIFIED** (registro MD+JSON mismo commit). R-21 LOTE 1 `20261213140000` queda PENDIENTE (fuera de este plan, gobernada por su propia misión).

**Discrepancias y cómo se resolvieron:** (1) fila 104 del ledger con sha256 mal transcrito en el INSERT manual inicial — no corregible (ledger solo-adición + UNIQUE(version)); veracidad restablecida por documentación (§11.1 nota 1 del expediente) y sha computado programáticamente en todas las demás filas; (2) primera corrida de la suite E2E 250/252 por 429 transitorio de Supabase (rate limit) — re-ejecutada 252/252 sin cambios; (3) residuo del control vivo de A2b (INSERT válido sin factura, permitido por diseño) eliminado inmediatamente con DELETE acotado (id + condiciones), conteo de receipts de vuelta a 109; (4) huecos de id 105 en el ledger por INSERT fallido no persistente (comportamiento normal de secuencia).

**Evidencia completa:** `evidence/s11g-rollout/` (sondas PRE/POST por paso) + §11 del expediente. Detalle operativo: `worklog/14122026-f5-s11g-production-rollout.md`.

---

## 7. Nota posterior (2026-12-15) — Rectificación auditable de hashes del ledger (ADNEGOCIO-LEDGER-HASH-RECONCILIATION-001)

El mecanismo formal para rectificar hashes mal registrados del `production_migration_ledger` (caso fila 104, §6 anterior) existe desde la migración `20261215120000_ledger_hash_rectification_registry.sql`. Su aplicación productiva NO está cubierta por este runbook F5: exige un procedimiento §11g independiente autorizado expresamente por el propietario, con esta secuencia:

1. **Aplicar la migración** `20261215120000` (crea las tablas del registro; 0 filas de datos) por el canal gobernado Management API §11g, con PRE/POST fail-closed propios.
2. **INSERT de autorización** en `production_migration_ledger_rectification_authorizations` con la frase literal del propietario acotada a la fila exacta (id + versión + hash original erróneo).
3. **INSERT de rectificación** en `production_migration_ledger_rectifications` (FK a la fila original, copia del hash erróneo como evidencia, hash corregido = sha256 del archivo canónico, motivo y evidencia).
4. **Verificación** con `ledger-sync-check`: la fila pasa de `HASH_MISMATCH` a `MATCH_RECONCILED` solo si TODO el contrato se valida (autorización viva, cadena lineal íntegra, stored == valor real de la fila, corrected == bytes canónicos).

La fila original del ledger NUNCA se toca (append-only por diseño, triggers 55006). Una rectificación errónea se sustituye con una fila NUEVA (`supersedes`), jamás editando la evidencia. Dictamen forense de la fila 104, clasificación de las 5 discrepancias conocidas (solo 22/25/104 son errores de transcripción rectificables; 73/100 son divergencias legítimas NO rectificables con este mecanismo) y batería completa: `docs/audits/ADNEGOCIO-LEDGER-HASH-RECONCILIATION-001/README.md`.

**NOTA POSTERIOR (2026-12-16) — EJECUTADO:** esta secuencia se ejecutó en la misión `ADNEGOCIO-LEDGER-HASH-RECTIFICATION-PRODUCTION-ROADMAP-REBASELINE-001` con autorización expresa del propietario (frase literal por fila): (1) migración `20261215120000` aplicada por el canal §11g (fila 114 del ledger, 2026-12-15 14:00 UTC; verificación de catálogo 15/15); (2) autorizaciones insertadas para las filas 22/25/104; (3) rectificaciones de las filas **22 y 25 APLICADAS** (`MATCH_RECONCILED` ×2 en `ledger-sync-check`); (4) la rectificación de la **fila 104 fue RECHAZADA por el propio contrato del mecanismo**: el hash almacenado real mide **65 caracteres** (la transcripción errónea insertó un carácter), lo que contradice el CHECK `rectifications_sha256_format ^[0-9a-f]{64}$` — INSERT abortado transaccionalmente (rollback limpio verificado), autorización `RECTAUTH-20261215-104-1` sin usar; su resolución exige una migración futura que amplíe el CHECK (decisión §11g del propietario). Respaldo fresco con restauración real verificada (13/13 conteos + FAC-0009 + hash de ledger) y copia cifrada al propietario. Detalle y evidencia: expediente §9 + `audit-evidence/ledger-rect-prod-20261216/`.
