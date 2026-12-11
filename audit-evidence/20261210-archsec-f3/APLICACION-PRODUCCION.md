# Evidencia de aplicación en producción — ADNEGOCIO-ARCH-SEC-F3-001 (§11g)

**Fecha/hora:** 2026-12-10T13:59Z · **Canal:** Management API (`management_api`) · **Proyecto:** CostproBD, ref `wthkddeleylijmonclxg` (identidad verificada inmediatamente antes de escribir, por el guard CP-INFRA-019 con `projectRef` explícito).

## Identidad verificada (PRE a la escritura)

- Ref del proyecto destino: `wthkddeleylijmonclxg` (CostproBD — PRODUCCIÓN).
- Migración: `supabase/migrations/20261210130000_arch_sec_f3_audit_events_harden.sql`
- sha256 del contenido aplicado: `0f20bf82fe22be2ce500d63bcd07c3a3655433a83cc65714ff39025cab55da7e`
- Autorización: propietario (mandato de la misión §6, alcance exclusivo ARCH-SEC-F3; doble flag del guard: `ALLOW_PROD=read-only` + `ALLOW_PROD_WRITE=I_UNDERSTAND`).

## PRE (capturado y re-verificado antes de aplicar)

`tabla_existe=true · rls_on=true · force_rls=false · grants_anon=4 · grants_authenticated=4 · grants_public=0 · grants_service_role=7 · politicas=3 · filas=0 · content_hash=ba2b45bdc11e2a4a6e86aab2ac693cbb` — coincide con el estado previsto del hallazgo H-03 (forense FASE A). Sondas REST PRE: anon → HTTP 200 `[]` (superficie abierta); service_role → HTTP 200 `[]`.

## Resultado de la aplicación

SQL ejecutado sin error (verificación fail-closed interna superada) → `NOTIFY pgrst 'reload schema'` enviado → POST 9/9 marcas OK:

`rls_habilitada ✓ · grants_anon_cero ✓ · grants_authenticated_cero ✓ · grants_public_cero ✓ · politicas_cero ✓ · grants_service_role_intactos ✓ (7) · filas_conservadas ✓ (0→0) · hash_datos_intacto ✓ (ba2b45bdc11e… PRE→POST idéntico) · comment_documental ✓`

## Verificación posterior por catálogo (read-only, roles reales)

- SQL `SET LOCAL ROLE anon` → **42501 permission denied for table audit_events**.
- SQL `SET LOCAL ROLE authenticated` → **42501 permission denied**.
- SQL `SET LOCAL ROLE service_role` → OK (count=0; canal privilegiado bypassrls operativo).
- REST anon GET `/rest/v1/audit_events` → **HTTP 401 `{"code":"42501"}`** (PRE: 200 `[]` — exposición cerrada a nivel de privilegio).
- REST service_role → HTTP 200.
- `pg_policy`/`role_table_grants`: 0 políticas, 0 grants anon/authenticated.
- Informe de deriva ANTES/DESPUÉS: `docs/audits/ADNEGOCIO-ARCH-SEC-F3-001/evidence/drift-report-{ANTES,DESPUES}.md` (única variación: políticas 452→449, exactamente las 3 contradictorias; constraints/triggers/índices/funciones idénticos).
- Idempotencia: re-ejecución `--check` → «Endurecimiento YA APLICADO» + 9/9 OK.

## Registro en el libro (paso 2 del procedimiento)

Fila INSERTada en `public.production_migration_ledger`: `version=20261210130000 · file=supabase/migrations/20261210130000_arch_sec_f3_audit_events_harden.sql · sha256=0f20bf82fe22be2ce500d63bcd07c3a3655433a83cc65714ff39025cab55da7e · applied_at=2026-12-10 13:59:57.910802+00 · mechanism=management_api · evidence=docs/audits/ADNEGOCIO-ARCH-SEC-F3-001/ (canal §11g) · applied_by=owner_authorized:arch-sec-f3 · status=applied`.

`ledger-sync-check` (read-only) tras la aplicación: 7 discrepancias preexistentes (lote reconstructed_historical CP-MASTER-001-G1 20261128153000..153600 y el PENDIENTE conocido 20261128173000 de CP-SEC-EXCHANGE-RATES, documentado en su propio expediente §4) — **ninguna involucra la versión 20261210130000** (fila y archivo en el repo de esta misión quedan sincronizados).

## Contenido de la escritura (unicidad verificada)

Única escritura ejecutada: la migración de endurecimiento (REVOKE + DROP POLICY + COMMENT, cero DML, cero DDL destructivo) y la fila del ledger (solo-adición). Ninguna otra tabla, rol u objeto tocado. Sin PII ni secretos en esta evidencia.
