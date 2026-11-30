# CP-CYCLE5-FINAL-EXECUTION-AND-CLOSURE-001 — Expediente de cierre definitivo

**Fecha:** 2026-11-30 (ejecución) / 2026-12-01 (cierre) · **Repo:** Nardian90/Costpro · **App:** ADNegocio
**Alcance:** fusión de los PR #1761/#1762/#1763, aplicación de migraciones pendientes a producción, verificación funcional real y certificación del Ciclo 5.
**Veredicto: MISIÓN COMPLETADA — código, base de datos y aplicación sincronizados y verificados.**

---

## 1. Estado inicial y SHA de partida

| Elemento | SHA / valor |
| --- | --- |
| `main` al iniciar la misión | `d01b85ec2` (Merge PR #1760) |
| PR #1761 (Submayor) — head de partida | `78032f188` |
| PR #1762 (P3 integración) — head de partida | `34ce9de5` |
| PR #1763 (Ledger §11g) — head de partida | `e792e410f` |
| Base común de los 3 PRs | `5e43321b1` (1 commit por detrás de `main`) |
| Árbol de trabajo local | limpio, sin cambios pendientes |

Comprobación inicial: los 3 PRs estaban `mergeable: true`; #1761 en `unstable` por un run de CI legítimamente activo (no bloqueado); `main` tenía los checks de `d01b85ec2` ya en `completed|success` (los dos jobs que aparecían `in_progress` terminaron solos con éxito — ver §12).

## 2. PR revisados y decisiones tomadas

**PR #1761 — Submayor Contable por Movimientos (CP-FIN-SUBMAYOR-001).** 50 archivos, +4744/−37. Revisión completa: migración `20261130120000_cp_fin_submayor.sql` (3 RPC **STABLE, SECURITY DEFINER, search_path fijo `public,pg_temp`**, gate `is_admin_check/can_manage_store_as` fail-closed, ACL EXCLUSIVA `service_role` con REVOKE a PUBLIC/anon/authenticated); 3 rutas API `withAuth` que pasan `p_user_id` desde la sesión (jamás del cliente) y validan parámetros fail-closed; vista `fin-submayor` registrada en `TerminalShell`/`VALID_VIEWS`/`navigation-map` con breadcrumb contextual; navegación al documento de origen (Recepciones, Servicios Recibidos, Historial de Ventas); exportadores PDF/Excel; tests de contrato (migración + componentes). La revisión independiente incluida en el PR (CP-FIN-SUBMAYOR-REVIEW-001) había corregido R1 (crítico: `fin_get_entry_detail` con `SELECT` sin FROM) y R2 (saldo acumulado con orden canónico). **Decisión: fusionar tras actualizar la rama con `main` y re-corrida completa de CI.**

**PR #1762 — Integración real de P3 (`fin_coverage_report`) en ADNegocio.** 4 archivos, +539/−2. `FinCoverageBlock` consume la RPC vía el cliente Supabase de sesión (`supabase.rpc('fin_coverage_report', {p_store_id, p_from, p_to})`), tipos espejo del RETURNS TABLE, sin recalcular contabilidad en el cliente, estados de carga/error/reintento/vacío, recarga al cambiar tienda/período/refreshKey, exportación CSV con los datos exactos, integrado como bloque 4 de la pestaña **Conciliación** (no hay pantalla aislada). Tests con mock RPC tipado (fix de CI tsc estricto). **Decisión: fusionar (no requiere migración: P3 ya estaba aplicada en producción).**

**PR #1763 — Trazabilidad §11g en `production_migration_ledger`.** 16 archivos, +1405/−12. Migración `20261130120000_cp_master_s11g_ledger_registration.sql`: 7 INSERTs idempotentes (`WHERE NOT EXISTS`) con `status='reconstructed_historical'` (el CHECK de la tabla se AMPLÍA sin tocar el trigger append-only ni filas existentes), fechas REALES de BD para las 4 operaciones de datos (G-INIT 19:51:29.463Z · G-QA 19:57:21.305Z · G2-M13 20:01:50.988Z · G2-PP 20:07:14.568Z) y fecha-de-sesión declarada para los DDL sin marca (P2, G1, P3), `mechanism` siempre `owner_authorized_* (§11g)`, SHA-256 citados verificados contra los archivos del repo (P2 `1630a726…`, P3 `3c606964…` y los 7 hashes de G1 — coincidencia exacta), DO final fail-closed. Batería E2E aislada `S11G-LEDGER-BATTERY-PASS`. **Decisión: fusionar resolviendo conflicto de allowlist (deduplicación) y regenerando el manifiesto.**

## 3. Correcciones realizadas

1. **Conflicto de fusión #1763 vs #1761 en `ci-gate-allowlist.json`:** ambas ramas añadían una entrada para `ensure_fin_initialization` (hallazgo preexistente de P2). **Resolución: UNA sola entrada deduplicada** (razón combinada con la verificación ACL H1 en producción, `added_by` de ambas misiones, vence 2027-03-31) y changelog `_updated` con ambas sentencias. JSON validado.
2. **Conflicto en `audit-evidence/INFRA-011/e2e-migrations-manifest.json`:** cada PR añadía su migración en posición 240 con digests distintos. **Resolución: regeneración canónica** con `scripts/e2e/build-migrations-replay.mjs` → 656 considerados / 241 incluidos, ambas migraciones (pos 240 y 241).
3. **Ramas desactualizadas:** las 3 se actualizaron con `main` antes de su fusión (merge commit por PR) y su CI se re-corríó sobre el head final — no se aceptó CI de commits anteriores.
4. En el propio PR #1761 (ya hechos por su rama antes de esta misión): fix R1 (partida doble sin FROM), fix R2 (orden canónico del saldo), breadcrumb, allowlist de hallazgo preexistente, manifiesto regenerado.

## 4. PR efectivamente fusionados y sus commits

| PR | Título | CI del head final | Merge commit |
| --- | --- | --- | --- |
| #1761 | Submayor Contable (CP-FIN-SUBMAYOR-001) | ALL_GREEN en `d891e17dc` (5 runs) | `e79f9a8eb` |
| #1762 | Integración real de P3 en ADNegocio | ALL_GREEN en `03f0ffaaf` (3 runs) | `ff147db8d` |
| #1763 | Trazabilidad §11g (7 ejecuciones) | ALL_GREEN en `b003f15b0` (5 runs) | `65ff32d3a` |

Método: **merge commit** (el del repositorio), títulos/mensajes convencionales, sin commits ajenos. Evidencia: `evidencia/pr-17xx-estado.json` (state=merged, merge_commit_sha) y `evidencia/ci-pr-17xx.json`.

## 5. Migraciones aplicadas, timestamp y hash

| Migración | SHA-256 del archivo | Estado previo en producción | Aplicación |
| --- | --- | --- | --- |
| `20261130120000_cp_fin_submayor.sql` | `d8f8f818bb48d97ccdfe3ef8c32a520da162ed6251c350d16b395d8aefc25a6f` | fn_submayor=0 (no aplicada) | **UNA SOLA VEZ**, canal gobernado (Management API), PRE+POST fail-closed |
| `20261130120000_cp_master_s11g_ledger_registration.sql` | `67091aa95dbb679a08ff0f8fc8a56ca8c7e612bec56df484932f8c15f2d434bc` | ledger_ya_registradas=0 de 7 | **UNA SOLA VEZ**, mismo canal, idempotente por diseño |

**P3 (`20261129150000_cp_master_fin_coverage_report.sql`, SHA `3c606964…`) NO se re-aplicó** (regla §3 de la misión): la verificación PRE confirmó `fn_p3=1` y su integridad se certificó por SHA-256 del cuerpo vivo (§10). Rollback disponible y no utilizado: `supabase/rollbacks/20261130120000_rollback_cp_fin_submayor.sql`. El registro del submayor NO se insertó en `supabase_migrations` de producción: su trazabilidad queda en este expediente y en el manifiesto de replay del repo (canal quirúrgico §11g, mismo patrón que P3).

## 6. Evidencia PRE y POST

**PRE (antes de aplicar):** `fn_submayor=0 · fn_p3=1 · dep_is_admin_check=true · dep_can_manage≥1 · dep_fin_active_generation=true · dep_tablas=5 · stores=5 · generaciones=8 · aperturas=3 · fin_entries=4507 · fin_movements=15215 · fin_posting_errors=1 · ledger_filas=79`.

**POST inmediato (17/17 marcas OK):** 3 RPC presentes y STABLE+SECDEF+search_path · gates fail-closed (usuario NULL y usuario ajeno → ERR_UNAUTHORIZED) · ACL de las 3 RPC (anon/authenticated sin EXECUTE, service_role con EXECUTE) · ledger con 7 `reconstructed_historical` · CHECK de status ampliado · sin mecanismo `supabase%` en el ledger · **datos intactos PRE→POST** (stores=5, generaciones=8, aperturas=3, fin_entries=4507, fin_movements=15215, sin errores nuevos).

**Re-verificación en vivo posterior (JSON adjunto `evidencia/post-migraciones-reverificable.json`):** `verdict: POST-OK` — 9/9 marcas, gate fail-closed OK, ledger_filas 79→86 (+7 exactas).

## 7. Resultado de los controles de seguridad

- **RPC del submayor:** SECURITY DEFINER con `search_path = 'public', 'pg_temp'`; consultas 100 % parametrizadas (sin SQL dinámico por concatenación); gate de gestión fail-closed; ACL exclusiva `service_role` — un token `authenticated` NO puede invocarlas directamente (canal canónico: ruta API con sesión).
- **Rutas API:** `withAuth` obligatorio; `p_user_id` proviene de la sesión autenticada del servidor; regex de validación fail-closed por parámetro; mapeo de errores 403/400/500.
- **P3:** SHA-256 de `pg_get_functiondef` en producción = `17719b849faf5f3a…`, cuerpo idéntico a la migración; ACL `authenticated+service_role` (PUBLIC/anon revocados); gate fail-closed verificado (ERR_PERMISSION_DENIED sin gestión).
- **Aislamiento por tienda:** 4 pruebas de gate en producción (§9) — no existe vía para leer movimientos de otra tienda manipulando parámetros.
- **Sin operaciones destructivas:** nada de TRUNCATE/DROP de tablas existentes/borrados masivos; triggers, RLS, guards y mecanismos de inmutabilidad SIN tocar (el CHECK de status del ledger se amplió, el trigger append-only queda intacto y verificado).
- **Secretos:** escaneo del diff de los 3 PRs → cero coincidencias (`github_pat_`, `sb_secret_`, `sb_publishable_`, `eyJhbGciOi`, contraseñas).

## 8. Pruebas ejecutadas y resultados

| Suite | Ámbito | Resultado |
| --- | --- | --- |
| CI (TypeCheck + Lint + Unit Tests + Build) | rama #1761 `d891e17dc`, #1762 `03f0ffaaf`, #1763 `b003f15b0`, `main` `65ff32d3a` | **success ×4** |
| Test Coverage | ídem | **success ×4** |
| Security CI Gate | ídem | **success ×4** |
| SQL Security Gate | ídem | **success ×4** |
| E2E Aislado (CostproE2E, suite smoke sobre BD aislada con centinela) | las 3 ramas de PR | **success ×3** (en `main` es manual por diseño) |
| Batería ledger §11g (transaccional BEGIN…ROLLBACK en aislada) | PR #1763 | **S11G-LEDGER-BATTERY-PASS** |
| Batería de revisión del Submayor (35/35) | PR #1761 | **PASS** |
| Validación funcional en producción (26 checks) | esta misión | **PASS 26/26** |

Todos los runs asociados al commit exacto que se fusionó (`evidencia/ci-*.json`); no se aceptó CI de commits anteriores.

## 9. Validación funcional del Submayor (producción real, solo lectura)

Con identidad real de BD simulada por JWT (`SET LOCAL ROLE service_role` + `p_user_id` de sesión — canal idéntico al de la ruta API) sobre **ENERVIDA-VITALLCONS**, período completo de la generación activa:

- **A1** Partida doble del RPC: Debe = Haber = **75.625.516,91 CUP**, diferencia **0,00**.
- **A2** Debe y Haber del RPC == SQL independiente sobre `fin_movements×fin_entries` (generación activa): idénticos hasta el centavo.
- **A3** Líneas: **3.831 filas** (paginación completa de 8 páginas) y total interno == 3.831 del SQL independiente; asientos **1.146** == SQL.
- **A4** Saldo acumulado por cuenta: **3.831/3.831 filas** idénticas a la ventana SQL canónica (orden fecha→posted_at→entry_id→id, naturaleza-aware activo/gasto vs resto).
- **B** `fin_get_entry_detail` (VS-000241-2026 · G2-M13): 2/2 partidas, Debe=Haber=**16.801 CUP**, flag de equilibrio correcto.
- **C** `fin_get_entries_for_document`: consistente con `fin_entries` (el documento no tiene asientos en la generación activa → RPC y SQL coinciden en 0).
- **G** Gates: no-miembro → `ERR_UNAUTHORIZED` · cobertura sin gestión → `ERR_PERMISSION_DENIED` · encargado de ENERVIDA consultando PUERTO PADRE → `ERR_UNAUTHORIZED` · **control positivo**: encargado multi-tienda (ENERVIDA+PUERTO PADRE) consultando Puerto Padre → **permitido** (el gate es por membresía real, no por tienda activa de sesión).

Archivo completo: `evidencia/prod-validation-funcional.json` (verdict PASS).

## 10. Validación funcional de P3 (fin_coverage_report)

- **Integridad:** SHA-256 de la definición viva `17719b849faf5f3a48ac457861195936902cc1c7d879e4da973b5f9efd1886fb` — mismo valor registrado en el ledger §11g; cuerpo idéntico al de la migración `20261129150000`.
- **Consumo real:** la RPC se consume desde `FinCoverageBlock` (pestaña Conciliación) con la sesión autenticada del usuario; el período de la pestaña alimenta `p_from/p_to`; el bloque se recarga al cambiar tienda/período/«Actualizar».
- **Coherencia:** ejecución en vivo 2026-11 → 7 filas por tipo documental; invariantes `universo = con_asiento + sin_asiento` y `con_asiento = en_generacion_activa + en_superseded` cumplidas en todas las filas; VENTA universo=49, generación activa=49.
- **ACL:** `authenticated` con EXECUTE (consumo directo del cliente de sesión), `anon`/`PUBLIC` revocados.

## 11. Estado del ledger §11g

`production_migration_ledger` contiene **7 filas `reconstructed_historical`** (79→86 filas totales), con trazabilidad completa:

| version | applied_at (fuente) | mechanism |
| --- | --- | --- |
| `20261129140000` (P2) | 2026-11-30T00:00Z (convención de sesión, declarada) | owner_authorized_management_api (§11g) |
| `CP-MASTER-001-G1` | 2026-11-30 (fecha de sesión, declarada) | owner_authorized_sql_console (§11g) |
| `CP-MASTER-001-G-INIT` | **2026-11-29T19:51:29.463Z (marca real de BD)** | owner_authorized_sql_console (§11g) |
| `CP-MASTER-001-G-QA` | **2026-11-29T19:57:21.305Z (marca real de BD)** | owner_authorized_sql_console (§11g) |
| `CP-MASTER-001-G2-M13` | **2026-11-29T20:01:50.988Z (marca real de BD)** | owner_authorized_sql_console (§11g) |
| `CP-MASTER-001-G2-PP` | **2026-11-29T20:07:14.568Z (marca real de BD)** | owner_authorized_sql_console (§11g) |
| `20261129150000` (P3) | 2026-11-30T00:00Z (convención de sesión, declarada) | owner_authorized_manual_execution (§11g) |

Sin fechas ni hashes inventados (los SHA citados se verificaron contra los archivos del repo); ningún registro manual marcado como migración estándar de Supabase; trigger append-only intacto; filas `applied` históricas sin alterar.

## 12. Estado de CI de `main`

- Los dos jobs que aparecían `in_progress` en `d01b85ec2` (**CI** run 46466663834 y **Test Coverage** run 46466663888) terminaron **legítimamente con éxito** (verificado en vivo; no eran jobs bloqueados ni huérfanos). Diagnóstico: ejecuciones activas normales que concluyeron; no se canceló nada.
- El run `in_progress` de la rama #1761 al iniciar la misión (46478361047, job «TypeCheck + Lint + Unit Tests + Build») también concluyó **success**.
- Tras los 3 merges: `main` `65ff32d3a` — **Security CI Gate / SQL Security Gate / CI / Test Coverage = success**; **cero runs activos o pendientes inexplicables en todo el repositorio**.
- «E2E Aislado (CostproE2E)» es un workflow **manual (workflow_dispatch)** por diseño del repo; corre por PR y bajo demanda, no en cada push a `main`.
- Build de producción: incluido en el job CI (TypeCheck + Lint + Unit Tests + **Build**) — success en `65ff32d3a`.

## 13. Comprobación de integridad contable

- **Partida doble global:** balance `Σ(débito−crédito) = 0,00` sobre 15.215 movimientos.
- **Asientos:** 0 asientos descuadrados (toda entrada con |Debe−Haber| ≤ 0,005).
- **Histórico intacto:** `fin_entries=4507`, `fin_movements=15215` idénticos PRE→POST de la aplicación; sin UPDATE/DELETE sobre asientos; documentos comerciales sin tocar; las 5 tiendas y sus membresías intactas; monedas y saldos diferenciados (FIN-009 respetado por el submayor: totales en CUP contable, desglose nominal por moneda original).
- `fin_posting_errors=1`: hallazgo PREEXISTENTE a esta misión (era 0 al aplicar P3 el 2026-11-30T13:29Z; el propietario operó después — fin_entries 4499→4507). **No fue creado ni modificado por esta misión**; es exactamente el tipo de incidencia que el Submayor y P3 reportan visiblemente. No se alteró (regla: no tocar datos históricos/operativos fuera del alcance).

## 14. Problemas detectados y resolución

| # | Problema | Resolución |
| --- | --- | --- |
| 1 | Conflicto latente allowlist+manifiesto entre #1761 y #1763 | Deduplicación + regeneración canónica; CI verde |
| 2 | CI de rama #1761 en `in_progress` y E2E fallido del commit anterior (`c1075aacb`) | El head correcto (`78032f188`→`d891e17dc`) terminó verde; el fallo previo quedó obsoleto por los fixes R1/R2 |
| 3 | Ramas 1 commit detrás de `main` | Merge de `main` en cada rama + CI re-corrido antes de fusionar |
| 4 | PRE de aplicación detectó dependencia inexistente (`fin_active_generation_internal`) introducida por el verificador de esta misión | Corregido el verificador con las dependencias REALES de la migración (`is_admin_check`, `can_manage_store_as`, `fin_active_generation`); PRE pasó y aplicó |
| 5 | Validación funcional: `p_limit` interno de 500 filas por diseño devolvía 50/500 vs 3.831 | Paginación con `p_offset` (8 páginas → 3.831/3.831 exactas) |
| 6 | Validación funcional: pruebas de gate con identidades mal elegidas (admin de plataforma permitido en cualquier tienda por diseño; clerk en la tienda objetivo) | Re-selección de identidades verificadas contra `profiles`/`memberships`; 4/4 gates y control positivo PASS — el comportamiento del gate es el correcto |
| 7 | `fin_posting_errors=1` en producción | Preexistente a la misión (operación del propietario); reportado, no alterado |

## 15. SHA final de `main`

- SHA de `main` con los tres PRs de trabajo fusionados: **`65ff32d3a`** (`Merge pull request #1763`).
- SHA final definitivo: el **merge commit de este PR de expediente**, que se registra en el comentario de fusión y en la respuesta al propietario (el expediente no puede contener su propio SHA antes de existir). `main` queda sincronizada con producción: ambas migraciones aplicadas una sola vez y verificadas en vivo.

---

## Tabla de cierre

| Componente | Resultado exigido | Estado |
| --- | --- | --- |
| PR #1761 Submayor | Fusionado y funcional | **CUMPLIDO** — merge `e79f9a8eb`, validación funcional PASS en producción |
| PR #1762 P3 | Fusionado y funcional | **CUMPLIDO** — merge `ff147db8d`, consumo real en Conciliación |
| PR #1763 Ledger | Fusionado y trazabilidad verificada | **CUMPLIDO** — merge `65ff32d3a`, 7 filas verificadas en BD |
| Migraciones pendientes | Aplicadas y verificadas | **CUMPLIDO** — 2 aplicadas UNA VEZ, PRE/POST fail-closed |
| P3 en producción | Integridad confirmada | **CUMPLIDO** — SHA `17719b84…`, sin re-aplicación |
| Seguridad y RLS | Controles satisfactorios | **CUMPLIDO** — ACL/gates/aislamiento 4/4, RLS y guards intactos |
| Partida doble | Débitos = créditos | **CUMPLIDO** — D=H=75.625.516,91 · balance global 0,00 |
| Integridad histórica | Sin alteraciones | **CUMPLIDO** — contadores PRE→POST idénticos |
| CI de main | Verde | **CUMPLIDO** — `65ff32d3a` success ×4, sin runs pendientes |
| Build de producción | Correcto | **CUMPLIDO** — job CI incluye Build, success |
| E2E | Correcto | **CUMPLIDO** — aislada success ×3 ramas + baterías PASS |
| Expediente final | Publicado en el repositorio | **CUMPLIDO** — este directorio + evidencias |

**Nota de trazabilidad:** el workflow E2E en `main` es manual por diseño del repositorio; su verificación equivalente en cada PR es la suite aislada con centinela. Las 7 cuentas `@costpro.test` no se eliminaron ni se les asignaron membresías (fuera de alcance). Sin rotación de credenciales. G-INIT/G-QA/G2-M13/G2-PP/G1 no re-procesados.
