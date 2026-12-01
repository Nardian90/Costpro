# CP-CYCLE5-S11G-PROD-REGISTRATION-001 — Aplicación §11g + re-certificación del surface (2026-12-02)

## Alcance ejecutado (con autorización expresa del propietario)

1. **Aplicación §11g en producción (CostproBD, `wthkddeleylijmonclxg`) de**
   `supabase/migrations/20261130120000_cp_master_s11g_ledger_registration.sql`
   + **registro de su fila propia** en `production_migration_ledger`
   (paso 2 de `docs/OPERATIONS/PROCESO_CAMBIOS_PRODUCCION.md`).
2. **Re-certificación del surface de seguridad**: re-export de
   `supabase/security-contract/contract-surface.sql` desde LIVE + gate en vivo + estático
   + **retiro de la entrada baseline obsoleta `create_sale_v2/34`** (`LIVE_FUNCTION_NOT_REPRESENTED`)
   de `ci-gate-allowlist.json` (el propietario la conocía como «create_sale_v2/36» — la aridad VIVA).

## Autorización

Frase del propietario (sesión previa): «autorizo a registrar en producción la fila de libro
§11g de esta migración» + instrucción directa de la sesión 2026-12-02 («aplica la migración
pendiente de aplicar a producción (§11g); al aplicarla, retira la baseline create_sale_v2 y
re-certifica el surface»). Guard doble flag (`ALLOW_PROD=read-only ALLOW_PROD_WRITE=I_UNDERSTAND`)
+ identidad del proyecto verificada inmediatamente antes de escribir (nombre `CostproBD`,
ref exacto).

## Hallazgo PRE (importante, honesto)

Los EFECTOS del archivo (ALTER del CHECK + 7 INSERTs §11g) ya estaban presentes en
producción al iniciar esta sesión (7/7 filas `reconstructed_historical`, ids 84-90, CHECK
ampliado) — aplicación previa por canal §11g fuera de `supabase_migrations`, sin marca de BD
de su momento ni actor registrado. Esta sesión: re-ejecución verbatim del archivo (idempotente,
0 filas nuevas, DO fail-closed interno 7/7 PASS) + registro de la fila propia (id 91,
`applied`, sha256 `67091aa9…`, `owner_authorized_management_api (§11g)`). Libro: 86 → 87 filas.

## ANOMALÍA CONCURRENTE (documentada, sin acción correctiva)

Durante la sesión (ventana ~20:08-20:19 UTC) 4 filas del libro fueron **borradas físicamente**
(ids 54, 64, 74, 75 — versiones no recuperables; vecinos con patrón de duplicados sufijo `-2`,
p. ej. `20261110120000-2` en id 55, lo que sugiere deduplicación de registros repetidos).
El trigger `trg_production_migration_ledger_append_only` está habilitado (`tgenabled='O'`);
el borrado exigió bypass de superusuario ( Sesiones activas ajenas: 0 al momento de la
verificación; estado estable en lecturas repetidas (86 filas). NO fue operación de esta
sesión (todas las operaciones aquí fueron SELECT salvo el INSERT autorizado y la
re-ejecución idempotente del archivo). Se deja documentado para decisión del propietario:
quién, cómo y por qué se burló el append-only.

## Re-certificación del surface

- Verificación LIVE: `create_sale_v2` = única sobrecarga, **36 args** terminando en
  `p_customer_phone`, **idéntica** a la re-emisión del stream
  `20261128120000_cp_pos_transfer_identity_validation.sql` (PR #1742).
- Re-export: 236 funciones, sha256 `be726e09…` (diff +93/-2 vs snapshot anterior).
- Gate en vivo (`security-contract-test.cjs`): **236/236, 0 violaciones** (antes y después
  del retiro de la baseline).
- Gate estático (`security-contract-test-static.cjs`): **236/236 representadas en
  migraciones, 0 divergencias bloqueantes** (3 warnings MEDIUM/LOW preexistentes).
- `ci-gate-allowlist.json`: `source_of_truth_baseline` 6 → 5 entradas + nota de cierre
  en `_updated`.

## Controles del proceso (PROCESO_CAMBIOS_PRODUCCION)

- Paso 1 (archivo versionado): ya en main (PR #1763). No se modificó.
- Paso 2 (fila en libro): COMPLETADO — id 91, misma sesión que la aplicación.
- Paso 3 (evidencia): este directorio, sin PII ni secretos (escaneo: 0 coincidencias).
- Paso 4 (deriva pre/post): `drift-pre-20261202.md` / `drift-post-20261202.md` — catálogo
  IDÉNTICO PRE/POST (la operación no alteró el catálogo; drift de huella preexistente sin cambio).
- Paso 5 (sync libro↔repo): `ledger-sync-post-20261202.txt` — `20261130120000` ya no figura
  como pendiente. Quedan 7 `FICHERO_DESCONOCIDO` **preexistentes** (2 filas de log-unification
  cuyos archivos no están en el repo + 5 filas reconstruidas §11g sin archivo por diseño)
  y 2 migraciones log-unification sin fila — heredadas, fuera de alcance, listadas para decisión.

## BD aislada E2E (solo lectura, sin cambios)

`e2e-aislada-estado-20261202.json`: centinela=1; 187/231 tiendas archivadas (soft-delete);
54 usuarios baneados; 50 autores distintos de asientos `fin_entries` (residuo FK-bloqueado
que creció del ~38 documentado en `docs/audits/2026-12-01-fichas-costo-experto-ux/INFORME.md`,
consistente con +1-2 por corrida). Patrón canónico vigente en `e2e/fixtures/hard-cleanup.ts`.
El diseño del residuo queda FUERA DE ALCANCE por instrucción del propietario.

## Pendiente propietario (NO ejecutado, requiere frase propia)

- Fila de libro para la aplicación §11g de `20261128173000_cpsec_fx_backup_private.sql`
  (ADENDA 2026-12-01 §4). Sigue ausente (verificado hoy).
- Las 4 filas borradas del libro (anomalía concurrente) — revisar autoría y política.
