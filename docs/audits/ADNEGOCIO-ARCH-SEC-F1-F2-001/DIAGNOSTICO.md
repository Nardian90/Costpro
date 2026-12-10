# DIAGNOSTICO — ADNEGOCIO-ARCH-SEC-F1+F2-001

**Misión:** Cierre BOLA cross-store (F1, H-01) + aislamiento de `idempotency_registry` (F2, H-02) + resolución documental H-05/SEC-005 (preflight obligatorio).
**Fecha:** 2026-12-10. **Rama:** `fix/arch-sec-f1-f2-20261210` desde `main 7c6f3b767c82d79385a4037f635e736dbd320dba` (merge PR #1812, CI 8/8).
**Prioridad:** P1 — seguridad y aislamiento multitienda. **PR:** sin fusionar, abierto para revisión del propietario.

---

## 1. Preguntas de la misión y respuestas

### F1 — ¿Pueden las 2 rutas filtrar datos de otra tienda? → YA NO (cierre verificado)

`/api/inventory/estructura-costo` y `/api/received-services/analysis` exigían sesión pero aceptaban el `store_id` del cliente y consultaban con service-role sin verificar membresía (H-01, verificado por inspección de código en la auditoría; la ruta analysis además usaba el id del USUARIO como fallback de tienda). **Remediadas** con el patrón canónico del dominio (canViewStore, FIX F3-P0-02): validación UUID (400), membresía activa (403 cross-store), verificación producto↔tienda sin oracle de existencia (analysis), fallback eliminado, factory canónica, sin fuga de mensajes internos. Verificable de forma reproducible: 21 unit + 15 E2E (2 corridas) + BOLA gate 7/7. Detalle: `F1-BOLA-REMEDIATION.md`.

### F2 — ¿Puede `authenticated` leer el registro de idempotencia de otras tiendas? → YA NO (cierre verificado en producción)

La política `idem_reg_service_role_all` (`FOR ALL TO authenticated USING true`) hacía legibles las 1641 filas (resultados de operaciones incluidos) para cualquier usuario autenticado. **Migración `20261210120000`** (DROP POLICY + REVOKE a anon/authenticated, RLS ENABLE+FORCE intacta, guard fail-closed): aplicada primero en CostproE2E (batería 7/7) y después en producción bajo CP-INFRA-019 (doble flag, ledger §11g fila 102). Post-verificación productiva: authenticated/anon → 42501 permission denied; service_role conserva 1641 filas; 0 políticas restantes; **anti-replay intacto** (misma clave+hash → resultado previo; hash distinto → ERR_IDEMPOTENCY_KEY_REUSE); datos íntegros; net-zero. Ningún flujo legítimo de checkout/sync/inventario/vales/nómina depende del acceso directo retirado (verificado por grep de consumidores + corrida E2E completa). Detalle: `F2-IDEMPOTENCY-ISOLATION.md`.

### Preflight H-05/SEC-005 — ¿Es explotable la auto-elevación de `profiles.plan`? → NO (dictamen Caso A)

El trigger SEC-005 (`trg_profiles_privileged_cols_guard` → `profiles_block_privileged_update()`) está **vigente en producción** (tgenabled O, hash del cuerpo = documentado `421bd364…`) y **rechaza efectivamente** el UPDATE de `plan` (y 9 columnas privilegiadas más) de un no-admin: `42501 COSTPRO_GUARD` demostrado con UPDATE real en CostproE2E (usuarios reales, BEGIN/ROLLBACK, net-zero); admin legítimo y canal server (auth.uid() NULL → webhook/billing) operan con normalidad. La evidencia anterior de H-05 evaluaba el predicado RLS por SELECT sin ejecutar UPDATE ni activar triggers — carencia corregida. **H-05 reclasificado P1→P2** (deuda funcional/arquitectónica); SEC-005 NO se modifica; la lógica de suscripciones NO se toca. Detalle: `H05-SEC005-VERIFICATION.md`.

## 2. Cambios entregados

| Bloque | Commits | Superficie |
|---|---|---|
| Preflight H-05 | docs | H05-SEC005-VERIFICATION.md + evidencia + reclasificación en ARCH-GLOBAL-001 (DIAGNOSTICO/METRICS/ROADMAP) |
| F1 | código + tests | 2 rutas + 1 modal + 21 unit + 15 E2E + BOLA gate + filtro CI |
| F2 | migración + aplicador | 20261210120000 (aplicada prod+E2E) + scripts/archsec-f2-apply.mjs (CP-INFRA-019) + writers.manifest + replay manifest |
| Expediente | docs | Este expediente (5 documentos + evidence/) |

**Migraciones aplicadas a producción: 1** (F2 — expresamente autorizada §6). **Sin DDL adicional, sin cambios de reglas de negocio, sin datos comerciales tocados** (verificación de conteos antes/después en evidencia).

## 3. Evidencia clave (todo reproducible, scripts en `evidence/`)

| Evidencia | Contenido |
|---|---|
| `h05-sec005-probe.json/.mjs` | Producción read-only: función, trigger, tgenabled, hash, ACL, semántica plan |
| `h05-sec005-e2e-efectivo.json/.mjs` | UPDATE efectivo en E2E: no-admin 42501 / admin OK / server-ctx OK / net-zero |
| `f2-estado-vivo-prod.json/.mjs` | Estado ANTES de F2: grants, política única, columnas (sin store_id), ACL funciones, bypassrls, conteos |
| `f2-apply-e2e.json` | Aplicación E2E + post-verificación 8/8 |
| `f2-bateria-e2e.json/.mjs` | Batería §5.4 casos 1-7 en E2E (denegación, service_role, replay, key-reuse, net-zero) |
| `f2-apply-prod.json` | Aplicación productiva gobernada + post-verificación 8/8 |
| `f2-post-verify-prod.json/.mjs` | Post-verificación productiva final (read-only + ROLLBACK) |

## 4. Hallazgos derivados (registrados, fuera de alcance)

1. **Claves de API del proyecto CostproE2E rotadas al formato nuevo** (`sb_publishable_…`/`sb_secret_…`): los JWT del prompt de sesión ya no son válidos (401). El `.env.e2e-run` local fue regenerado con las claves vigentes vía Management API. **Acción recomendada al propietario:** actualizar los secretos del Environment `e2e-isolated` de GitHub Actions (E2E_SUPABASE_ANON_KEY / E2E_SUPABASE_SERVICE_ROLE_KEY / NEXT_PUBLIC_* del workflow) — de lo contrario el workflow E2E Aislado manual fallará en el global-setup. (No se commitearon las claves — regla §9.)
2. **`idempotency_keys`** (tabla hermana): grants residuales a anon/authenticated sin políticas (default-deny hoy) — misma familia de superficie innecesaria que los 60 grants residuales de DATABASE-SECURITY §3; candidata a la misión de higiene de grants (H-03/ARCH-SEC-F3 o barrido de grants residuales).
3. **Flake de signIn en E2E** (PR #1738, invalid_credentials para usuarios recién creados del run): se manifestó de forma agresiva en corridas locales repetidas contra la BD aislada (4 corridas seguidas). Documentado en TEST-RESULTS.md §4 con taxonomía completa. No bloqueante para esta misión (evidencia principal = corrida 1 íntegra + spec F1 15/15 en 2 corridas), pero **debería abordarse en ARCH-E2E-F4** (fidelidad/estabilidad del pipeline) — p. ej. aumentar backoff del fixture o pre-warm del primer signIn del run.
4. **(Continuación 2026-12-11) D1-D4 — superficie DB del dominio Servicios Recibidos bajo PostgREST directo:** D1 `srl_insert_authenticated` con WITH CHECK unilateral; D2 `scd_insert_authenticated` unilateral (contaminación de costos); D3 RPC `get_product_cost_analysis` sin acote de tienda en el join (el importe proviene de `scd`); D4 `spol_read` `USING(true)` legible cross-store (familia H-02, mal clasificada como catálogo en ARCH-GLOBAL-001 §2). **Migración PREPARADA y VALIDADA de forma reversible** (`evidence/f1-db-hardening-prepared.sql` + `f1-db-hardening-rollback-validation.json`: 4 gaps reproducidos → 4 cierres 42501/exclusión demostrados, legítima intacta, net-zero) — sin aplicación productiva por límite de alcance del encargo. **Prioridad recomendada: P2** — candidata a misión de seguimiento inmediata vía CP-INFRA-019.

4. **(Continuación 2026-12-11) D1-D4 — superficie DB del dominio Servicios Recibidos bajo PostgREST directo:** D1 `srl_insert_authenticated` con WITH CHECK unilateral; D2 `scd_insert_authenticated` unilateral (contaminación de costos); D3 RPC `get_product_cost_analysis` sin acote de tienda en el join (el importe proviene de `scd`); D4 `spol_read` `USING(true)` legible cross-store (familia H-02, mal clasificada como catálogo en ARCH-GLOBAL-001 §2). **Migración PREPARADA y VALIDADA de forma reversible** (`evidence/f1-db-hardening-prepared.sql` + `f1-db-hardening-rollback-validation.json`: 4 gaps reproducidos → 4 cierres 42501/exclusión demostrados, legítima intacta, net-zero) — sin aplicación productiva por límite de alcance del encargo. **Prioridad recomendada: P2** — candidata a misión de seguimiento inmediata vía CP-INFRA-019.

## 5. Riesgos residuales

| Riesgo | Evaluación |
|---|---|
| Lectura de `idempotency_registry` por un futuro grant accidental | Mitigado por diseño: RLS ENABLE+FORCE sin políticas aplicables = default-deny aunque aparezca un grant; el guard DO de la migración documenta el estado objetivo |
| Consumidor futuro que necesite leer idempotencia desde el cliente | Deberá pasar por RPC SD server-side (patrón existente) — nunca por lectura directa |
| F1: rol nuevo con permisos de consulta distintos | `canViewStore` es el patrón canónico del dominio; cualquier cambio de modelo de lectura se aplica en un solo lugar (`src/lib/roles.ts`) |
| H-05 (39 escrituras directas) | Persiste como P2 (deuda funcional/arquitectónica, roadmap F6a-e); la parte crítica (profiles.plan) está contenida por SEC-005 (este expediente) |
| H-04 (fidelidad E2E) | Intacto — deuda P1 independiente conservada en hoja de ruta (fuera de alcance expreso) |

## 6. Criterios de aceptación (encargo §11)

| # | Criterio | Estado |
|---|---|---|
| 1 | Las 2 rutas F1 rechazan reproduciblemente accesos de otras tiendas | ✅ 403 E2E ×2 corridas + 21 unit + gate |
| 2 | Los permisos legítimos de lectura siguen funcionando | ✅ caso 8 (clerk/roles solo lectura) unit+E2E; admin/superadmin bypass correcto |
| 3 | `authenticated` ya no accede directamente a `idempotency_registry` | ✅ verificado en producción (42501) |
| 4 | Los flujos de idempotencia del negocio siguen funcionando | ✅ anti-replay prod+E2E; smoke set completo PASS (corrida 1) |
| 5 | Migración aplicada y registrada bajo CP-INFRA-019 | ✅ ledger §11g fila 102, sha256 89306baa… |
| 6 | Sin modificación de datos comerciales de producción | ✅ 1641 filas intactas; solo DDL autorizado |
| 7 | Tests afectados y gates aplicables pasan | ✅ TEST-RESULTS.md §1/§5 (CI certificará en el PR) |
| 8 | H-05 con dictamen corregido según evidencia SEC-005 | ✅ Caso A, reclasificado P1→P2, docs actualizadas |
| 9 | Checkpoints publicados | ✅ commits+push por bloque (worklog inicial → preflight → F1 → F2/docs) |
| 10 | PR abierto para revisión del propietario | ✅ sin fusionar |

### 6.1 Criterios de la continuación (encargo SEC-F1+F2-001 §8)

| Criterio | Estado |
|---|---|
| Filtro explícito `received_services.store_id` donde corresponde | ✅ 3 rutas de costeo (estructura-costo, costeo-dinamico, simulate) bajo cliente administrativo |
| Prueba de regresión multitenant aprobada | ✅ 18/18 unit + 26/26 E2E real (BD aislada) + control negativo (sin el cambio, 3 tests fallan) |
| BOLA corregido en todas las rutas identificadas | ✅ 6 rutas del dominio + 10 consumidoras revisadas; 12/12 gate |
| Escribir/modificar/eliminar cross-store rechazado SIN mutación | ✅ PATCH ×3 variantes, DELETE, distribute, links → 403/404 con CERO mutaciones (unit probes + E2E integridad post-403) |
| Identificadores del cliente no evaden autorización | ✅ la tienda REAL se resuelve server-side; store_id del cliente nunca es autorización |
| Operativa legítima preservada | ✅ misma-tienda unit+E2E 200/201; RPC legítimo 50→50 en validación reversible |
| F2 validado sin reaplicación | ✅ 0 políticas / 0 grants / 1641 filas / ledger 102 (re-verificación read-only) |
| Migración productiva F2 no reaplicada | ✅ sin ninguna operación DDL sobre producción en la continuación |
| Manifiestos compartidos reconciliados sin pérdida | ✅ replay MATCH; main 256 / F1+F2 257 / F3 257, sin duplicados ni omisiones; F3 intacta |
| TypeScript y lint | ✅ scoped tsc 0 err · ESLint 0 err 0 warn |
| Suite aplicable aprobada | ✅ unit api 78 archivos 871/871 · bola 12/12 · E2E 26/26 · sql/writers/replay PASS |
| Build validado | ✅ CI del PR e2929f3f1: 10/10 SUCCESS (TypeCheck+Lint+Unit+Build) + E2E Aislado 238/238 (spec F1 26/26, net delta 0) |
| PR actualizado con evidencia | ✅ commit e2929f3f1 + comentario #issuecomment-7599111018 con resultados |
| Worklog actualizado | ✅ sesión 2 completa |
| Sin regresiones conocidas | ✅ (D1-D4 documentados como riesgos residuales con fix preparado) |

## 7. Recomendación de próxima misión

**ARCH-SEC-F3** (limpieza de `audit_events` — grants CRUD a anon+authenticated y política PERMISSIVE contradictoria en tabla muerta): P2, superficie mínima, misma plantilla de migración gobernada de F2. En paralelo, actualizar los **secretos del Environment e2e-isolated** (claves rotadas, §4.1) antes del siguiente workflow E2E manual. Después, **ARCH-E2E-F4** (fidelidad de la BD aislada, H-04 — que también absorbería el hardening del flake de signIn documentado aquí).
