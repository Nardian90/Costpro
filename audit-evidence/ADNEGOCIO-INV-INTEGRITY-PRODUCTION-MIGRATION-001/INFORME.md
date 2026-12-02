# Acta de aplicación productiva — migración `20261202000000` — ADNEGOCIO-INV-INTEGRITY-PRODUCTION-EXECUTION-AND-CLOSURE-001

**Fecha real de ejecución:** 2026-12-02 (19:43–20:15 UTC) · **Producción:** CostproBD, ref `wthkddeleylijmonclxg`, us-east-1, ACTIVE_HEALTHY, PostgreSQL 17.6

---

## 1. Autorización del propietario (compuerta literal)

> **AUTORIZO MIGRACIONES ATRASADAS PROD: 20261202000000**

Emitida expresamente por el propietario en la misión. Alcance: aplicar EXCLUSIVAMENTE
`20261202000000_recep_gw_sync_product_stock_tiebreak.sql` mediante el procedimiento gobernado §11g.
No autoriza otras migraciones, reconciliaciones de datos, ni modificaciones de otros componentes.

## 2. Identificación certificada (re-verificada HOY, sin reutilizar evidencia anterior)

| Elemento | Valor | Verificación |
|---|---|---|
| SHA de `main` | `35e16e614a51a6f79d7d87574e2702b455c31a19` | clon fresco + `git ls-remote` (sin descendientes) |
| Migración | `supabase/migrations/20261202000000_recep_gw_sync_product_stock_tiebreak.sql` | SHA-256 `94902f69f2e37000a7a17b9f737e52741b59e91ddbe89a87058fd5bf11b8eeea` (blob `8627cddf…`, commit origen `c1fe4557b`, sin commits posteriores) |
| Rollback | `supabase/rollbacks/20261202000000_rollback_recep_gw_sync_product_stock_tiebreak.sql` | SHA-256 `691b9360bfe7413a10677357f8cd8fd33eb8faad4341b07f0436c4a8f43e4054` (blob `15f3986c…`) |
| Expediente previo | Prevalidación `ADNEGOCIO-INV-INTEGRITY-PRODUCTION-PREFLIGHT-001` | huellas y marcas PRE idénticas a las sondadas hoy — expediente sigue VÁLIDO |
| Discrepancia de fecha | El informe de prevalidación muestra «2026-12-03» | errata del reloj del sandbox (UTC+8 adelantado); fecha real del ciclo: **2026-12-02**. Resuelta usando timestamps reales de las consultas de hoy; no invalida contenido |

## 3. FASE 1 — Respaldo / punto de restauración (control PENDING de la prevalidación → **PASS**)

- Salva completa cifrada FRESCA de producción: `pg_dump 17.12 -Fc` a las **2026-12-02T19:52:02Z** (exit 0),
  13.4 MB (BD 115 MB), 4923 entradas TOC, 235 secciones TABLE DATA — verificación directa (no histórica).
- Cifrada en ZIP con la passphrase designada por el propietario (protocolo de salvas); `unzip -t` OK;
  SHA-256 zip `c57767daf42ffef62a96a15a6e071609256406176ad57edafbbc2d338a90f515`, dump `93655450bb6439ad1e653f55beddef483718e9600d5c73758ec5b4d7f617fe81`.
- Censo de filas (CP-INFRA-020 T5) a las 19:57:51Z: 35 tablas; products 452 / inventory 350 / stock_movements 2002 — coherente con el expediente.
- Respaldos gestionados Supabase: lista vacía (plan Free) → la salva propia es el punto de restauración aplicable.
- Detalle completo: `respaldo-evidencia.json`.

## 4. FASE 2 — Estado PRE (sondas read-only, 19:58:55 UTC) — idéntico al expediente

- Libros: `schema_migrations` 12 filas (máx `20260615000003`) y `production_migration_ledger` 87 filas
  (última `20261130120000`) — **0 filas** de `20261202000000` en ambos.
- `sync_product_stock()` versión ANTIGUA confirmada: SHA-256 cuerpo `9ec79832…`, re-consulta `ORDER BY … LIMIT 1`
  presente, `NEW.balance_after` ausente, comentario NULL, md5(functiondef) `709a9f12…` = huella certificada.
- `fn_sync_inventory_on_movement()`: SHA-256 `13b6572e5ab60799f9a3e0ec3ab498576b7ec52e67ff18489f14536ac5aea6af` (intacta).
- 4 triggers sobre `stock_movements`; ACL `{postgres=X/postgres,service_role=X/postgres}`; conteos 452/350/2002/5/1055; 0 desfases; 0 empates 24 h; 0 balance_after NULL.
- `20261201120000` y `20261201130000`: efectos ausentes (`update_vale_salida_pending` no existe; `transactions.payment_status` no existe) → sin aplicar y FUERA de alcance (no se tocaron).
- Drift-report PRE capturado como línea base (exit 1 esperado por divergencias de certificación preexistentes; ver §8).

## 5. FASE 3 — Canal gobernado §11g verificado

- `scripts/apply-migration.mjs` verbatim de `main` (clon limpio @ `35e16e61`): resuelve el ref REAL desde
  `NEXT_PUBLIC_SUPABASE_URL`, invoca el guard, envía el archivo ÍNTEGRO por Management API
  `/v1/projects/{ref}/database/query` y emite `NOTIFY pgrst, 'reload schema'`; HTTP no-OK → exit 1 sin reintentos.
- Guard CP-INFRA-019 (`assertNotProduction`): **5/5 comportamientos correctos** (bloqueo sin flags; doble flag
  para escritura; lectura sin flag bloqueada; destino desconocido bloqueado aun con flags; E2E conocido libre) — `guard-cpinfra019-pruebas.txt`.

## 6. FASE 4 — Aplicación (ÚNICA, sin reintentos)

Comando exacto (expediente §9.3):

```
ALLOW_PROD=read-only ALLOW_PROD_WRITE=I_UNDERSTAND \
  node scripts/apply-migration.mjs \
    supabase/migrations/20261202000000_recep_gw_sync_product_stock_tiebreak.sql \
    --target prod --confirm-prod
```

Resultado (`aplicacion-20261202-salida.txt`):

- Guard: `AUTORIZADO (explícito): escritura contra producción https://wthkddeleylijmonclxg.supabase.co`
- SQL: **HTTP 201** · NOTIFY pgrst: **HTTP 201** · exit **0** · ejecutada UNA sola vez (21:05 no hubo segundo envío; sin rollback).
- Huella previa re-verificada inmediatamente antes (`sha256sum` = `94902f69…`).

## 7. FASE 5 — Libro gobernado

- INSERT idempotente (expediente C.4, verbatim — `ledger-insert-20261202000000.sql`) por el canal
  `owner_authorized_management_api (§11g)`: **HTTP 201**, fila **id 92** creada a las
  `2026-12-02 20:05:05.245998+00` con `sha256=94902f69…`, `applied_by=owner`, `status=applied`.
- `scripts/ops/ledger-sync-check.mjs`: **EXIT 1 por deuda PREEXISTENTE** — 7 filas
  `FICHERO_DESCONOCIDO` anteriores a esta misión (2 de `cp_log_unification` 2026-11-21 + 5
  `reconstructed_historical` de CP-MASTER-001 registradas el 2026-11-30 por `20261130120000`).
  **Demostración de no-regresión** (`ledger-sync-PREvsPOST-simulacion.txt`): la clasificación con y sin
  la fila id 92 es IDÉNTICA (mi registro no añadió ninguna discrepancia); `20261202000000` SALIÓ de
  `SIN_APLICAR` (52 vs 53) y su archivo existe en el repo. El EXIT 0 obligatorio queda Bloqueado por
  deuda ajena a esta migración → INCIDENCIA documentada (sección 10), sin tocar el libro (append-only)
  ni fabricar archivos para maquillar el control.

## 8. FASE 6 — Certificación POST (sondas 20:06:54 UTC) — **19 PASS · 0 FAIL**

Ver `marcas-POST-20261202.md`. Marcas del expediente (§9.4):

| Marca | Esperado | Obtenido |
|---|---|---|
| SHA-256 del cuerpo | `699593edb13084db45f3e917f95da272e0741f6c9ffe8a7c72c72710132daab2` | **idéntico** |
| `NEW.balance_after` | Presente | Presente |
| Re-consulta antigua | Ausente | Ausente |
| Comentario de misión | Presente | Presente (`ADNEGOCIO-ARCH-RECEPCIONES-PILOT-001…`) |
| SECURITY DEFINER / search_path / owner / ACL | Conservados | `true` / `public,pg_temp` / `postgres` / ACL intacta |
| 4 triggers | Idénticos al PRE | Textualmente idénticos (pg_get_triggerdef) |
| `fn_sync_inventory_on_movement()` | Sin cambios | `13b6572e…` idéntico |
| Libro gobernado | Registro correcto | id 92, sha256 correcto |
| Datos | Sin cambios atribuibles | delta 0 en products/inventory/stock_movements/stores/transactions; 0 desfases |

**Drift-report POST** (20:08:17Z) vs PRE (20:03:58Z): única variación **+1 CUERPO DISTINTO (36→37) =
`sync_product_stock/0`** — el efecto INTENCIONADO de la migración (la huella certificada del repo aún
guarda el md5 antiguo). Ningún otro objeto cambió (674 funciones, 413 SD, RLS 187/187, 175 triggers,
contrato 236 entradas con 0 faltantes). `drift-comparacion-PRE-POST.md`.

## 9. Gobernanza posterior (rama/PR separados)

- `contract-surface.sql` REGENERADO desde el LIVE nuevo: diff quirúrgico (solo cuerpo de
  `sync_product_stock` + timestamp). Contrato estático: **OK** (exit 0, 0 divergencias bloqueantes).
  Contrato LIVE: **236/236 funciones PASS, 0 violaciones**. BOLA: 5/5.
- Excepción `sync_product_stock/0` (`BODY_DRIFT_FROM_MIGRATION`) RETIRADA de
  `source_of_truth_baseline` en `ci-gate-allowlist.json` (7→6 entradas) SOLO tras verificar que el
  contrato refleja el estado productivo nuevo. JSON válido.
- Entregado en rama `chore/contract-surface-sync-product-stock-20261202` (PR separado).

## 10. Incidencias y decisiones

1. **ledger-sync-check EXIT 1 (deuda preexistente)** — 7 `FICHERO_DESCONOCIDO` anteriores a la misión;
   demostrado con simulación PRE/POST que este registro no añadió ninguna. Resolución segura propuesta:
   misión de gobernanza del libro futura (clasificar esas filas o versionar sus archivos); NO se tocó el
   libro ni se fabricaron archivos.
2. **Discrepancia de fecha de la prevalidación** («2026-12-03» vs real 2026-12-02) — errata de reloj del
   sandbox; este acta usa timestamps reales de consultas nuevas.
3. **Canal pg directo IPv6 no disponible en el sandbox** — pg_dump/pg/psql operaron por el session pooler
   IPv4 oficial `aws-1-us-east-1.pooler.supabase.com:5432` (usuario `postgres.<ref>`). El canal de APLICACIÓN
   fue la Management API (idéntico al expediente), no el pooler.
4. **drift-report vía node fetch falló de forma intermitente** — el script oficial se ejecutó con éxito por
   reintento con rutas relativas (sin modificar el script); métricas PRE y POST capturadas.
5. **Recomendación reiterada**: rotación de credenciales circuladas en claro (PAT y passphrase de salvas).

## 11. Escrituras totales emitidas a producción en esta misión (declaración exhaustiva)

1. El SQL íntegro de la migración `20261202000000` (CREATE OR REPLACE FUNCTION sync_product_stock + COMMENT ON FUNCTION) — UNA vez.
2. `NOTIFY pgrst, 'reload schema'` — UNA vez, inmediatamente después.
3. El INSERT idempotente del expediente en `public.production_migration_ledger` — UNA vez.

NINGUNA otra escritura. No se ejecutaron UPDATE/DELETE/reconciliaciones; no se deshabilitaron triggers;
no se alteraron permisos; no se aplicó rollback; no se aplicaron `20261201120000` ni `20261201130000`.

## 12. Criterio de éxito (expediente §9.7) — CUMPLIDO

(1) huella nueva exacta ✓ (2) comentario ✓ (3) atributos y ACL ✓ (4) 4 triggers ✓ (5) sin cambios de datos
atribuibles ✓ (6) fila del libro con SHA-256 correcto ✓ y ledger-sync-check con INCIDENCIA documentada por
deuda preexistente demostrada (única desviación, no atribuible a esta migración) (7) drift sin divergencias
nuevas salvo la intencional ✓ (8) evidencia completa en esta carpeta ✓.
