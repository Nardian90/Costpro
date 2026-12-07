# ADNEGOCIO-SEC-B8-VOID-POLICY-C — WORKLOG del expediente

> Registro cronológico de la ejecución. Estado: **IMPLEMENTADA — PR #1804**
> (HEAD `efe6966fb`) abierto SIN fusionar: pendiente la autorización del
> propietario para aplicar las migraciones a producción.

## 2026-12-07 — Fase 0: recuperación de contexto

- Sandbox reciclado: re-clonado del repositorio desde origin (working tree
  limpio). `.env` + `.env.e2e-run` regenerados con `make-envs.sh`
  (verificado `.gitignore`).
- GitHub en vivo: `main` = `6cae398beec5630bedd30f612a203fbe071b426c`
  (merge PR #1803, cierre PILOT-008) — coincide con la base del encargo.
  0 PRs abiertos; checks del HEAD 3/3 SUCCESS; Vercel Production desde ese
  SHA. Sin cambios post-cierre en ventas/seguridad.
- Worklogs raíz leídos (arquitectura-006/007 + anteriores pertinentes).
- Evidencias B-8 de septiembre leídas y **contrastadas con el código**: el
  MODELO C ya existía (dd3f32765, 2026-09-05) con ventana 30 s y RPC
  client-callable; los restos pendientes eran exactamente la ventana y la
  vía directa. Matriz de superficies reconstruida (DIAGNOSTICO §2).

## Fase 1: diseño e implementación

- Rama `feat/b8-void-policy-c-20261207` desde `main` @ `6cae398be`.
- **Migración `20261207120000`**: `can_pos_undo_transaction` con
  `INTERVAL '300 seconds'` + guard `created_at > now() → false`; cuerpo de
  `void_transaction` re-emitido idéntico (base 20261020000001) con mensaje
  de política actualizado a 5 minutos. Nivel 2 intacto.
- **Migración `20261207120100`**: `REVOKE EXECUTE void_transaction` de
  PUBLIC/anon/authenticated; `GRANT service_role` explícito. Rollback
  documentado en la propia migración.
- **Ruta `POST /api/pos/undo`** (`src/app/api/pos/undo/route.ts` delgada +
  `src/server/pos-undo/{contracts,service}.ts` server-only con guard
  runtime): withAuth → CSRF → rate-limit 5/min → Zod `.strict()`
  (transactionId/reason) → lectura server-side del registro → boundary
  `can_pos_undo_transaction` (decisión) → ejecución `void_transaction` con
  `p_user_id = session.user.id` → mapeo de errores estable
  (404/409/422/403 con `ERR_NOT_SELLER`/`ERR_UNDO_WINDOW_EXPIRED`/
  `ERR_POS_ROLE_REQUIRED`/`ERR_UNDO_WINDOW_INVALID`).
- **Hook**: `useInvertDocument` rama sale → `apiFetch('/api/pos/undo')`;
  eliminada la RPC directa del navegador (único consumidor de aplicación).
- **UI**: `POS_UNDO_WINDOW_SECONDS=300` + `POS_UNDO_WINDOW_MS` exportados de
  `src/lib/roles.ts` (fuente única de presentación); toast 5 minutos +
  textos/errores alineados en `usePOSCheckout.ts`.

## Fase 2: pruebas unitarias/integración

- `src/__tests__/integration/iteration-14-b8-modelo-c.test.ts` actualizado:
  PT-B8.4 sin la aserción de 30 s histórica; nuevas **PT-B8.7** (ventana
  300 s + futuro + invariante del cuerpo de void), **PT-B8.8** (ACL: REVOKE
  a PUBLIC/anon/authenticated, GRANT service_role, sin GRANT a navegadores
  en sentencias ejecutables), **PT-B8.9** (ruta: capas, contrato estricto
  funcional con campos forjados → rechazado, boundary antes de ejecución,
  actor = sesión, hook sin RPC directa, guard server-only).
- Nuevo `src/__tests__/api/pos-undo-route.test.ts`: drive del handler REAL
  (mismo patrón que reverse-route-recovery) — 14 casos: flujo autorizado
  (orden boundary→ejecución, args exactos), 400 con identidad forjada,
  404/409/422, 403 diferenciados (ajena/ventana/rol/inconsistente),
  fail-closed ante error del boundary, errores de la RPC propagados sin
  éxito falso, payload inválido sin tocar DB.
- Resultado local: **59/59** (2 archivos) + **233/233** suites colaterales
  que referencian void_transaction (services-item-type pin, iteration-rls,
  11-1/3/5, 19-b10b, reverse-route-v1-retirement, reverse-route-recovery).
- `tsc --noEmit` limpio.

## Fase 3: E2E aislado

- Nuevo `e2e/flows/b8-void-policy.spec.ts` (21 escenarios: 15 Nivel 1
  + 5 Nivel 2 + 1 UI) con presupuesto de rate-limit documentado (≤4 llamadas
  por bucket de usuario). Filtro CI ampliado
  (`.github/workflows/e2e-isolated.yml` + `b8-void-policy`).
- Manifiesto de replay regenerado (249 migraciones del tramo, incluye las
  2 nuevas) — `build-migrations-replay.mjs --check` = **MATCH**.
- (Resultados de la corrida aislada: ver actualización al final.)

## Fase 4: documentación

- `STATE-MACHINES.md` §4 (venta): ventana 300 s + vía `/api/pos/undo` +
  evidencia actualizada.
- Catálogo `BUSINESS-RULES-CATALOG.md` POS-007 reescrito (5 minutos,
  decisión de producto, canal técnico, ACL).
- Manifiesto `business-rules-manifest.json`: POS-007.tests ampliado
  (edición quirúrgica, JSON validado, gate estático PASS).
- `knowledge/help`: `04-configuracion/roles-y-permisos.md` (bandera
  `canUndoSales`, tabla MODELO C, nota de canal técnico),
  `01-tutoriales/02-primera-venta.md`, `03-inventario/flujo-punto-de-venta.md`,
  `02-como-hacer/11-como-ver-historial-ventas.md` (30 s → 5 minutos).
- Expediente (este directorio) + worklog raíz
  `worklog/07122026-b8-anulacion-ventas.md`.

## Fase 5: gates y corrida E2E — RESULTADOS (2026-12-07)

**Gates locales (sandbox):**

| Gate | Resultado |
|---|---|
| TypeScript (`tsc --noEmit`) | ✅ 0 errores |
| ESLint | ✅ 0 errores; 1717 warnings = **idéntico A/B a `main`** (deuda preexistente) |
| Vitest completo (por bloques, OOM del sandbox) | ✅ **~7 405 passed / 0 failed** (api 702 · ci 14 · components 1388 · contracts 53 · docs 4 · e2e-fixtures 111 · help 26 · hooks 296 · integration 1418 · ipv-ventas 156 · legal 28 · lib 1655 · migrations 877 · navigation 258 · scripts 75 · server 193 · services 87 · store 133 · ui 22 · unit 103 · validation 61 · work-dates 46 · r05 5; ~95 skips preexistentes) |
| UI Supabase Gate (AST) | ✅ PASS + **prune oficial 401 → 400** (retirada la entrada `useDocumentActions → rpc void_transaction`) |
| TS Security (SEC-TS) | ✅ PASS |
| BOLA contract | ✅ 5/5 |
| Route auth (SEC-003) | ✅ PASS (ruta nueva cubierta por `withAuth`) |
| Security contract static | ✅ PASS con baseline source-of-truth añadida (`void_transaction/4`: BODY_DRIFT + ACL_DRIFT intencional hasta deploy autorizado; 3 warnings MEDIUM/LOW preexistentes de frescura del surface) |
| Writers (CP-INFRA-019) | ✅ OK |
| Destructive guard (CP-INFRA-020) | ✅ sin destructivos sin guard |
| CP-BRA-001 estático | ✅ GATE PASS (36/36 reglas, 7 dominios) |
| SQL estático | ✅ exit 0 |
| Build | **CI del PR** (OOM del sandbox — mismo criterio que PILOT-008) |

**Base aislada CostproE2E:**

- Replay aplicado: `--apply-replay` → **249/249** (4 aplicadas en la corrida, incluidas las 2 de B-8); centinela `true`; manifiesto `--check` MATCH.
- Verificación directa del ACL: `void_transaction` como anon → **42501 permission denied** (la revocación está viva en la base aislada).

**E2E (filtro CI completo, por bloques en el sandbox):**

| Bloque | Resultado |
|---|---|
| health-api \| isolated-db-sentinel \| auth \| data-hygiene-probe \| isolation-proof | 20 passed |
| inventory.spec.ts \| inventory-integrity | 47 passed |
| pos-checkout | 24 passed |
| fc-template-picker \| cpfin-reconciliation-tab | 10 passed |
| fin011-financial-cycle | 16 passed |
| catalog-write-gateway \| warehouse-material-request | 24 passed |
| roles-gateway | 14 passed |
| **b8-void-policy (nuevo)** | **21 passed** (incl. UI del toast de 5 min) |
| **TOTAL filtro CI** | **176/176 PASSED — 0 fallos** (sin necesidad de A/B contra main) |
| Guardrail net-zero (global-teardown + data-hygiene-guard) | **PASS — net delta = 0** (en TODAS las corridas) |

Incidencias reales de la corrida (resueltas):
1. El test UI exigía chromium-headless-shell 1255 (el caché tenía 1200) → `bunx playwright install chromium` → resuelto.
2. Primera corrida del spec: REV-004 capturaba stock tras la venta (aserción mal planteada) y REV-005 perdía el estado del setup al reiniciarse el worker (setup vivía en un `beforeAll` de un solo describe) → setup movido a `beforeAll` **a nivel de archivo** (re-ejecutable ante reinicios) + stock capturado antes de la venta → 21/21.
3. El build local muere por OOM del sandbox (4 GB) — validación delegada al check del PR (patrón PILOT-008).
4. **Iteración CI #1 (HEAD `efe6966fb`)**: 175/176 del E2E Aislado — único fallo B8-UI-001 por un defecto del PROPIO test: identificaba «la última venta del admin» con `order=created_at.desc`, pero la venta futura (+60 s) del test B8-VOID-009 ordena siempre como «más reciente»; en el runner rápido de CI (venta UI a +42 s de la de VOID-009) el poll leía la venta futura (completed) en lugar de la del flujo UI, aunque el undo muy probablemente SÍ se ejecutó. Localmente (dev más lento, venta UI a +150 s) no se manifestaba. Fix: capturar la venta EXACTA por su respuesta de `/api/pos/checkout` (`waitForResponse`) + capturar la respuesta de `/api/pos/undo` para diagnóstico inmediato. Re-verificado local: 21/21.
5. **Fallo unitario preexistente (NO de esta misión)**: `adn008-create-service-modal.test.tsx` («Fecha del pago» default HOY Habana) falla en la ventana 00:00–05:00 UTC en que la fecha UTC ≠ fecha Habana (la corrida CI#1 fue a las 04:26 UTC). Demostración A/B: el test y el componente son **byte-idénticos a `main`** (el diff de esta misión no los toca) y el fallo se reproduce localmente en esa ventana con ambos TZ=UTC y TZ=America/Havana (`expected '2026-12-07' to be '2026-12-06'`). Documentado en el PR; su corrección queda FUERA del alcance B-8 (§9).

## Fase 6: iteraciones de CI sobre el PR #1804

| HEAD | Checks | Resultado |
|---|---|---|
| `efe6966fb` (implementación) | 7/11 SUCCESS; fallos: Unit (flake adn008, ventana UTC/Habana 23:26 Habana) ×2 jobs, E2E 175/176 (B8-UI-001: defecto del propio test — la venta futura +60 s del fixture VOID-009 desplazaba `order=created_at.desc` en el runner rápido) | Diagnóstico + fix del test (captura exacta por `waitForResponse` del checkout y del undo) → `5f2a503a1` |
| `5f2a503a1` (fix) | **11/11 SUCCESS** — Security Audit · TypeCheck+Lint+Unit+Build · Unit & Integration · E2E Aislado ×2 (dispatch manual 176/176 + re-run del trigger pull_request tras colisión de buckets 429 entre corridas paralelas del filtro — 172+4/176, re-run SUCCESS) · SQL Static/DB · TS Security · UI Supabase Gate · Allowlist · Vercel Preview Comments | **CHECKS DEL HEAD EXACTO: TODOS SUCCESS** · Vercel Preview READY (`costpro-25ko4q6m7`) · PR mergeable (clean) |

Fallos preexistentes demostrados (no de esta misión):
1. **adn008-create-service-modal** («Fecha del pago» default HOY Habana): falla en la ventana en que la fecha UTC ≠ fecha Habana; archivos byte-idénticos a `main` (diff de la misión no los toca) + reproducción local con TZ=UTC y TZ=America/Havana (`expected '2026-12-07' to be '2026-12-06'`). La re-ejecución tras cerrarse la ventana pasó SUCCESS.
2. **Colisión de rate-limit entre corridas E2E paralelas** (misma BD aislada): el trigger `pull_request` + el dispatch manual corrieron el filtro completo con 5 min de separación; los buckets Postgres (ventanas largas de /api/roles y /api/audit/events) dejaron 429 en roles-gateway (RG-010/011, AE-002/003) en la segunda corrida. La primera corrida del MISMO HEAD pasó 176/176; el re-run en serie pasó SUCCESS. Lección: no despachar manualmente el workflow cuando el trigger de PR ya lo lanzó.

## Dictamen final del expediente

**POLÍTICA C IMPLEMENTADA Y CERTIFICADA EN E2E AISLADO.** Ventana del cajero
300 s server-side (única fuente `can_pos_undo_transaction`), POS Undo por la
vía server-side `/api/pos/undo` (actor = sesión, contrato estricto, boundary
normativa, service_role sin sustituir autorización), ACL de `void_transaction`
cerrada a navegadores (versionada), Nivel 2 intacto, UI alineada al contrato
de 5 minutos, matriz de roles/integridad/aislamiento probada 21/21 en E2E y
filtro CI completo 176/176 local. **NO se declara protegido en producción**:
las 2 migraciones requieren autorización expresa del propietario para
aplicarse a CostproBD (restricción §8); hasta entonces la ventana productiva
sigue siendo 30 s (política de roles/propiedad ya activa desde 20260905000001)
y la RPC conserva la ACL histórica (bloqueada por el cuerpo, no por ACL). El
PR queda PREPARADO sin fusionar mientras falte esa autorización.

