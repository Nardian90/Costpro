# MIGRATION-AND-APPLICATION.md — ADNEGOCIO-ARCH-SEC-F3-001
## Migración, aplicación en CostproE2E y aplicación productiva gobernada (§11g)

---

## 1. Artefactos

| Artefacto | Contenido |
|---|---|
| `supabase/migrations/20261210130000_arch_sec_f3_audit_events_harden.sql` | Prefijo único verificado (único `20261210130000` del stream; el frente F1+F2 añade su propia migración `20261210120000` — prefijos distintos, sin colisión; corrección de la afirmación original «que no añade migraciones», que era incorrecta) · guard de tabla ausente (no-op seguro en replay) · `ENABLE ROW LEVEL SECURITY` (idempotente) · `REVOKE ALL` a `anon`/`authenticated`/`PUBLIC` · `DROP POLICY IF EXISTS` de las 3 políticas contradictorias · verificación fail-closed interna (RLS on + grants 0 + políticas 0 + filas intactas; `RAISE EXCEPTION` en caso contrario) · `COMMENT` documental vía `EXECUTE` dentro del guard (seguro con tabla ausente) · `BEGIN/COMMIT` |
| `supabase/rollbacks/20261210130000_rollback_arch_sec_f3_audit_events_harden.sql` | Restaura el PRE exacto (grants CRUD anon/authenticated + 3 políticas) con ADVERTENCIA expresa de que reintroduce la exposición H-03; RLS se mantiene ON; cero DML; sin DROP |
| `scripts/archsec-f3-apply-prod.mjs` | Canal gobernado §11g (patrón CP-INFRA-019 / cpsec-fx-apply-prod): guard `assert-not-production` con doble flag (`ALLOW_PROD=read-only` + `ALLOW_PROD_WRITE=I_UNDERSTAND`) · PRE (estructura, grants, políticas, filas, hash de contenido, sondas REST) · detección idempotente de «ya aplicada» · aplicación UNA SOLA VEZ · `NOTIFY pgrst 'reload schema'` · POST con 9 marcas re-ejecutables (`--check`) · sondas REST PRE/POST · registro idempotente en `production_migration_ledger` |
| `scripts/e2e/archsec-f3-battery-e2e.mjs` | Batería de pruebas efectivas sobre CostproE2E (19 checks T1–T8 + idempotencia) — ver TEST-EVIDENCE.md; guard `assert-isolated-db` (CP-INFRA-011) |
| `src/__tests__/security/archsec-f3-audit-events-hardening.test.ts` | Prueba de contrato del artefacto (17 tests: guard de tabla ausente, revocaciones, DROP de políticas, sin CREATE POLICY, sin DML, fail-closed, alcance exclusivo, rollback con advertencia, cableado de gates, cero expansión de allowlists) |
| Gates | `writers.manifest.json`: +`scripts/archsec-f3-apply-prod.mjs` (guardProtected) +`scripts/e2e/archsec-f3-battery-e2e.mjs` (isolationProtected) · replay manifest regenerado: 257 migraciones (verificación `--check` MATCH) · `ci-gate-allowlist.json`: SIN cambios (clave `tables_without_rls` sigue vacía — cero expansión injustificada) |

## 2. Orden de ejecución (regla de oro: E2E primero, producción UNA vez)

1. **CostproE2E (lguovmvrozxgssupkwpf)**: PRE capturado y validado (3 políticas, 4+4 grants —
   réplica exacta del estado productivo del hallazgo) → migración REAL aplicada → batería
   19/19 PASS (TEST-EVIDENCE.md §2) → suite smoke 91/91 PASS con la BD endurecida →
   guardrail net-zero PASS.
2. **Gates/CI locales** (ver TEST-EVIDENCE.md §3) y **CI del PR** sobre el SHA exacto
   (checks automáticos del repositorio).
3. **PR independiente** hacia `main`, abierto para revisión arquitectológica (sin autofusión).
4. **Aplicación productiva** (§11g, UNA sola vez, PRE/POST y evidencia).
5. **Registro en `production_migration_ledger`** (mismo ciclo, conforme a
   docs/OPERATIONS/PROCESO_CAMBIOS_PRODUCCION.md).

## 3. Aplicación en PRODUCCIÓN (registro §11g — EJECUTADA 2026-12-10T13:59Z)

### 3.1 PRE (capturado antes de aplicar; script idempotente)

```
tabla_existe=true · rls_on=true · force_rls=false · grants_anon=4 · grants_authenticated=4 ·
grants_public=0 · grants_service_role=7 · politicas=3 · filas=0 ·
content_hash=ba2b45bdc11e2a4a6e86aab2ac693cbb
```
Sondas REST PRE: `anon` → HTTP **200** `[]` (superficie abierta — el hallazgo vivo);
`service_role` → HTTP **200** `[]` (canal privilegiado operativo).
Coincidencia con el estado previsto del hallazgo H-03: **SÍ** (idéntico al forense de FASE A).
PRE re-verificado inmediatamente antes de aplicar (`--check`: marcas ausentes = migración no aplicada).

### 3.2 Aplicación

- sha256 de la migración aplicada: `0f20bf82fe22be2ce500d63bcd07c3a3655433a83cc65714ff39025cab55da7e`.
- Comando (canal gobernado, una sola vez):
  `ALLOW_PROD=read-only ALLOW_PROD_WRITE=I_UNDERSTAND node scripts/archsec-f3-apply-prod.mjs`
- Ejecución: SQL aplicado sin error (verificación fail-closed interna superada);
  `NOTIFY pgrst 'reload schema'` enviado.
- Salida íntegra conservada en `evidence/apply-prod-20261210.log`; idempotencia verificada tras
  la aplicación (`evidence/apply-prod-check-post.log`: «YA APLICADO» + 9/9 marcas OK).

### 3.3 POST — verificación de 9 marcas

`rls_habilitada ✓ · grants_anon_cero ✓ · grants_authenticated_cero ✓ · grants_public_cero ✓ ·
politicas_cero ✓ · grants_service_role_intactos ✓ (7) · filas_conservadas ✓ (0→0) ·
hash_datos_intacto ✓ (ba2b45bdc11e… PRE→POST idéntico) · comment_documental ✓`

### 3.4 Verificación efectiva POST (roles reales + HTTP)

- **anon**: SQL `SET LOCAL ROLE anon; SELECT …` → **42501 permission denied for table audit_events**;
  REST GET → **HTTP 401** `{"code":"42501"}` (PRE: HTTP 200 `[]` — la exposición quedó cerrada a
  nivel de privilegio, no solo de filas).
- **authenticated**: SQL `SET LOCAL ROLE authenticated` → **42501 permission denied**.
- **service_role**: SQL `SET LOCAL ROLE service_role` → OK (count=0; bypassrls operativo);
  REST GET → **HTTP 200** (canal privilegiado operativo); grants de tabla intactos (7);
  `EXECUTE` de `log_audit_event`/`verify_audit_chain` intacto.
- **postgres** (propietario, bypassrls): canal de respaldo/sesgo intacto.
- **Deriva ANTES/DESPUÉS**: única variación en catálogo = políticas **452→449** (exactamente las
  3 contradictorias de audit_events); constraints 848, triggers 175, índices 728 y conteos de
  funciones idénticos PRE→POST (`evidence/drift-report-{ANTES,DESPUES}.md`; el resto del informe
  de deriva refleja el drift preexistente documentado H-13/H-14, no tocado por esta misión).

### 3.5 Registro en el libro

Fila INSERTada en `public.production_migration_ledger` (solo-adición, idempotente):
`version=20261210130000 · file=supabase/migrations/20261210130000_arch_sec_f3_audit_events_harden.sql ·
sha256=0f20bf82fe22be2ce500d63bcd07c3a3655433a83cc65714ff39025cab55da7e ·
applied_at=2026-12-10 13:59:57.910802+00 · mechanism=management_api ·
evidence=docs/audits/ADNEGOCIO-ARCH-SEC-F3-001/ (canal §11g) ·
applied_by=owner_authorized:arch-sec-f3 · status=applied`.

### 3.6 Informes de deriva y sincronización

- `node scripts/ops/drift-report.cjs` (vía Management API) ejecutado ANTES (línea base) y
  DESPUÉS de la aplicación (read-only): conservados en `evidence/drift-report-ANTES.md` /
  `evidence/drift-report-DESPUES.md`.
- `node scripts/ops/ledger-sync-check.mjs` ejecutado tras la aplicación (read-only):
  7 discrepancias **preexistentes** (lote reconstructed_historical CP-MASTER-001-G1
  20261128153000..153600 y el PENDIENTE conocido 20261128173000 de CP-SEC-EXCHANGE-RATES,
  documentado en su propio expediente §4) — **ninguna involucra la versión 20261210130000**
  (fila del libro y archivo del repo quedan sincronizados en esta rama).

### 3.7 Evidencia verificable

`evidence/` del expediente: forense PRE productivo (JSON + script), batería E2E (JSON + log),
sondas REST PRE/POST (`apply-prod-20261210.log`), idempotencia (`apply-prod-check-post.log`),
deriva PRE/POST, y archivo de evidencia operativa en
`audit-evidence/20261210-archsec-f3/APLICACION-PRODUCCION.md` conforme al paso 3 del
procedimiento (identidad del proyecto verificada inmediatamente antes de escribir; sin PII
ni secretos).

## 4. Rollback (solo bajo decisión expresa del propietario)

`supabase/rollbacks/20261210130000_rollback_arch_sec_f3_audit_events_harden.sql` restaura el PRE
(grants CRUD + 3 políticas PERMISSIVE). **ADVERTENCIA:** reintroduce exactamente la exposición
cerrada (SELECT/DELETE a todas las filas para anon/authenticated vía `USING true`). La reversión
debe registrarse como fila NUEVA del ledger (`status='rolled_back'`) conforme al procedimiento.

## 5. Coordinación con el frente F1+F2 — archivos compartidos y reconciliación

**Corrección documental (sesión de continuidad 2026-12-10):** los frentes F1+F2 (PR #1816) y F3
(PR #1813) comparten exactamente DOS archivos de infraestructura (la afirmación original de
«cero archivos compartidos» era incorrecta):

1. `audit-evidence/INFRA-011/e2e-migrations-manifest.json` — cada rama contiene 257 migraciones
   incluidas (256 comunes + la propia: F2 añade `20261210120000`, F3 añade `20261210130000`;
   intersección con sha256 idénticas — sin conflicto de contenido). Tras integrar ambos frentes
   el manifiesto conjunto debe contener **258 migraciones**, regenerado con el generador canónico
   (`node scripts/e2e/build-migrations-replay.mjs`, verificación `--check` → MATCH; sin edición
   manual de contadores ni del digest).
2. `scripts/lib/writers.manifest.json` — unión de entradas: `scripts/archsec-f2-apply.mjs`
   (guardProtected, del frente F1+F2), `scripts/archsec-f3-apply-prod.mjs` (guardProtected) y
   `scripts/e2e/archsec-f3-battery-e2e.mjs` (isolationProtected), ambas de F3; validación con
   `node scripts/lib/check-writers.mjs` (cero escritores sin protección).

Procedimiento (FASE 2): esperar la integración de PR #1816 en `main` → actualizar la rama F3
desde el nuevo `main` → conservar AMBAS migraciones y AMBAS entradas de escritores → regenerar
y verificar el manifiesto (258, MATCH) → re-ejecutar la batería y los gates sobre el HEAD
definitivo (FASE 3). Ningún cambio del agente F1+F2 debe perderse en la reconciliación.
