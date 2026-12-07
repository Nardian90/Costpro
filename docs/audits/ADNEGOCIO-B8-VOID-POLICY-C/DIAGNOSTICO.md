# ADNEGOCIO-SEC-B8-VOID-POLICY-C — DIAGNOSTICO

> **Misión:** Implementar la política diferenciada de anulación y reversión de
> ventas (**DECISIÓN C del backlog B-8**) aprobada expresamente por el
> propietario.
> **Riesgo:** CRITICAL (autorización, seguridad, ventas, inventario,
> aislamiento multitienda).
> **Rama:** `feat/b8-void-policy-c-20261207` · **Base:** `main` @
> `6cae398beec5630bedd30f612a203fbe071b426c` (PR #1803, cierre PILOT-008;
> verificado contra GitHub API: 0 PRs abiertos, 3/3 checks SUCCESS, Vercel
> Production desplegado desde ese SHA).
> **Fecha de ejecución:** 07/12/2026.

---

## 0. DECISIÓN DE PRODUCTO IMPLEMENTADA (MODELO C)

El propietario seleccionó el **MODELO C** y esta misión lo ejecuta **sin
ampliar alcance**. Matriz de autorización aprobada e implementada:

| Perfil | Operación permitida | Implementación |
|---|---|---|
| Admin (global `admin`/`superadmin`) | Anular (POS Undo de venta propia) y revertir ventas dentro de su ámbito | Nivel 1: `is_admin_check` transversal · Nivel 2: `can_admin_reverse_transaction` |
| Manager (membership) | Anular (propia) y revertir en sus tiendas autorizadas | Nivel 1 + Nivel 2 por membership activa |
| Encargado (membership) | Anular (propia) y revertir en sus tiendas autorizadas | idem |
| Cajero / clerk (membership) | **Deshacer exclusivamente sus propias ventas, máx. 300 s (5 minutos)** | Nivel 1: ownership estricto + ventana server-side |
| Almacenero / warehouse | No puede anular ni revertir ventas | Denegado en ambas capas |
| Costo | No puede anular ni revertir ventas | Denegado en ambas capas |
| Usuario básico u otros | No puede anular ni revertir ventas | Denegado en ambas capas |

**Reglas innegociables cumplidas** (verificación en §6):

1. La autorización se evalúa contra la identidad autenticada real
   (`session.user.id` / `auth.uid()`) y la tienda DEL REGISTRO (nunca del
   body).
2. Admin/manager/encargado no actúan fuera de su ámbito (membresía de la
   tienda de la venta; el nivel global queda limitado a
   `admin`/`superadmin` — autoridad global EXPLÍCITA del sistema, conservada
   sin ampliaciones: `is_admin_check`).
3. El cajero solo deshace ventas PROPIAS (`seller_id = actor`).
4. Ventana de **300 segundos** medida con reloj confiable del servidor
   (`now()` de PostgreSQL dentro de `can_pos_undo_transaction`).
5. El límite JAMÁS se calcula con la hora del navegador (el contrato Zod de
   la ruta ni siquiera admite fechas del cliente; `p_operation_date` fija la
   fecha EFECTIVA, no la ventana).
6. Tras los 300 s la denegación es ineludible aunque se manipule hora o
   parámetros (E2E B8-VOID-004/007).
7. Ningún perfil obtiene permisos por llamar la RPC directamente: la ACL de
   `void_transaction` ya no concede EXECUTE a `authenticated`/`anon`/`PUBLIC`
   (migración `20261207120100`, certificada en E2E; aplicación en producción
   pendiente de autorización — §7).
8. `user_id`/`seller_id`/`store_id`/fechas del cliente NUNCA son prueba de
   autorización (E2E B8-VOID-002/009, prueba de contrato con campos forjados
   → 400).

**Límite exacto de la ventana (definición normativa):** edad(venta) =
`now() − created_at` evaluada por el servidor en el momento del check.
Permitido ⇔ `0 ≤ edad ≤ 300 s` (límite INCLUSIVO: `created_at >= now() −
INTERVAL '300 seconds'`). Edad 299 s → permitido; 301 s → denegado; el punto
exacto 300.000 s es permisivo por definición (E2E B8-VOID-007 lo certifica
contra el reloj de PostgreSQL; 290 s/320 s se prueban por la ruta con margen
determinista frente a latencias).

---

## 1. RECUPERACIÓN DEL CONTEXTO (§1 del encargo)

### 1.1 Worklogs raíz leídos

- `worklog/06122026-arquitectura-007.md` (PILOT-008 — cerrado/certificado;
  B-8 registrado como «pendiente de decisión de producto», intacto).
- `worklog/06122026-arquitectura-006.md` (PILOT-007 — origen de las deudas
  de arquitectura; congelamiento expreso de B-8).
- Worklogs anteriores pertinentes: `04122026-ventas-cajero-express.md`
  (flujo POS), serie `04122026-arquitectura*.md` (puertas server-side).

### 1.2 Contraste con GitHub (en vivo, 07/12/2026)

- HEAD real de `main`: `6cae398beec5630bedd30f612a203fbe071b426c` = merge PR
  #1803 (cierre PILOT-008). Coincide con la base declarada del encargo.
- PRs abiertos: **0**. Últimos fusionados: #1803 (docs/pilot008-cierre),
  #1802 (feat roles+auditoría PILOT-008).
- Checks del HEAD `6cae398be`: **3/3 SUCCESS** (Security Audit · TypeCheck +
  Lint + Unit Tests + Build · Unit & Integration Tests).
- Vercel Production: deployment desde `main` @ `6cae398be` (READY).
- Sin expedientes posteriores ni cambios en ventas/seguridad tras el cierre
  de PILOT-008 (el sandbox se recicló y el repositorio se re-clonó desde
  origin; working tree limpio).

### 1.3 Evidencias B-8 leídas y CONTRASTADAS con el código actual

- `audit-evidence/20260904-w9-b8/12-verdict.txt` — veredicto forense
  (contradicción sistémica de políticas; decisión de producto requerida).
- `audit-evidence/20260904-w9-b8/03-role-policy.txt`,
  `04-code-trace.txt`, `07-ownership.txt`, `09-void-vs-reverse.txt`,
  `02-acl.txt`.
- **HALLAZGO CRÍTICO DEL CONTRASTE:** las evidencias de septiembre describen
  un sistema SIN política de roles, pero el código actual ( HEAD
  `6cae398be`) YA implementa el MODELO C desde el 2026-09-05 (commit
  `dd3f32765` «B-8 MODELO C», migración `20260905000001`), endurecido por
  `20261020000001` (items de servicio) y `20261027120000`
  (`is_admin_check` con superadmin). Los PILOT-007/008 registraron «B-8
  pendiente» refiriéndose a los restos NO decididos: **la ventana de 30 s
  heredada del POS clásico y la ejecución directa de la RPC desde el
  navegador**. El contraste demostró que los «hallazgos históricos» del
  encargo (ventana 30 s client-side, RPC client-callable sin rol) estaban
  PARCIALMENTE superados: la ventana 30 s existía pero era SERVER-SIDE, y la
  RPC tenía guards de política aunque seguía expuesta a `authenticated`.
- Documentación normativa leída: `docs/quality/business-rules/STATE-MACHINES.md`,
  catálogo y manifiesto (POS-007), `knowledge/help/04-configuracion/roles-y-permisos.md`,
  `.github/PULL_REQUEST_TEST_POLICY.md`.

---

## 2. AUDITORÍA TÉCNICA PREVIA — MATRIZ DE SUPERFICIES (§2 del encargo)

Verificación en vivo sobre `main` @ `6cae398be` (lectura de código + última
definición vigente por migración):

| Superficie | Quién podía llamarla (ANTES de esta misión) | Autorización efectiva (ANTES) | Cambio necesario → REALIZADO |
|---|---|---|---|
| RPC `void_transaction` | **Navegador** (EXECUTE `authenticated`+`PUBLIC` residual, vía `useInvertDocument` → PostgREST) y service_role | `auth.uid()` real + `has_store_access_as` + estado completed/voided + `can_pos_undo_transaction` (venta propia + **ventana 30 s** server-side + rol POS membership/admin global) | **Ventana 300 s + rechazo de fecha futura** (migración `20261207120000`) y **ACL cerrada a navegadores** (migración `20261207120100`; en producción, pendiente de aplicación autorizada). Cuerpo contable/inventario INTACTO |
| RPC `reverse_transaction_v2` | SOLO server (`postgres`+`service_role`) — contrato intacto | Identidad (p_user_id solo bajo service_role) + tienda + status completed + `can_admin_reverse_transaction` (admin/manager/encargado por membership o admin global) | **NINGUNO** (Nivel 2 intacto por diseño — no se «convierte» un nivel en el otro) |
| `POST /api/reverse` (type=transaction) | Cualquier sesión autenticada; boundary server-side | `withAuth` + CSRF + rate-limit 5/min + **boundary `can_admin_reverse_transaction`** (403 `ERR_INSUFFICIENT_ROLE` a clerk/warehouse/costo/usuario) + RPC | **NINGUNO** (ya era la vía canónica del Nivel 2; probado por matriz E2E B8-REV-*) |
| POS Undo (UI) | Usuario del POS con `canUndoSaleInStore` (admin/superadmin global o membership admin/manager/encargado/clerk) | Toast de **30 s** + `useInvertDocument` → **RPC directa del cliente** | **Toast de 5 minutos** (`POS_UNDO_WINDOW_MS`) + despacho a **`POST /api/pos/undo`** (server-side). Textos y errores alineados al nuevo contrato |
| Historial de ventas (`SalesHistoryView`) | Botón «Revertir» gated `canReverse(status) && canAdminReverseSaleInStore` | Boundary `/api/reverse` + RPC Nivel 2 | **NINGUNO** (el flujo void legado ya estaba eliminado; sin gates muertos) |
| Modal de reversión (`ReverseDocumentModal`) | Formulario → `/api/reverse` | Boundary + RPC Nivel 2 | **NINGUNO** |

**Invocaciones directas/indirectas de las RPC (búsqueda exhaustiva en
`src/`):** la ÚNICA llamada de aplicación a `void_transaction` era
`useDocumentActions.ts` (rama `type==='sale'`, usada por POS Undo). Ningún
servicio server-side ni endpoint adicional la invocaba. `useSalesHistoryView`
y `useReverseDocument` solo la referencian en comentarios (flujo muerto
eliminado en W9.5). E2E: ningún spec llama la RPC directamente. ⇒ la
migración a la ruta + revocación de ACL no rompe ningún consumidor legítimo.

---

## 3. DISEÑO: UNA SOLA AUTORIDAD DE AUTORIZACIÓN (§3 del encargo)

### 3.1 Autoridad única

La decisión vive en DOS funciones normativas de la base de datos (fuente
única, ya existentes — la misión NO inventó una segunda política):

- **Nivel 1 (POS Undo):** `can_pos_undo_transaction(tx_id, actor)` — estado
  `completed` + propiedad `seller_id = actor` + `created_at` no futuro + edad
  ≤ 300 s + (`is_admin_check(actor)` OR membership activa con rol
  `admin|manager|encargado|clerk` EN LA TIENDA DE LA VENTA`).
- **Nivel 2 (reversión administrativa):** `can_admin_reverse_transaction(actor,
  store)` — `is_admin_check(actor)` OR membership activa con rol
  `admin|manager|encargado` en la tienda de la venta. Sin ventana, venta
  ajena permitida.

La evalúan (en orden de barrera): la ruta `/api/pos/undo` (boundary
informativa, mensajes precisos) y el cuerpo de `void_transaction`
(última barrera, obligatoria). `/api/reverse` evalúa `can_admin_reverse_transaction`
antes de `reverse_transaction_v2`. **No existen condiciones de permisos
divergentes entre componentes**: la UI (`canUndoSaleInStore` /
`canAdminReverseSaleInStore`, espejos exactos) solo decide VISIBILIDAD.

### 3.2 Identidad (requisito A)

- Actor = sesión autenticada (`withAuth` → `session.user.id`); en la RPC,
  `auth.uid()`, y bajo service_role `p_user_id` SOLO lo inyecta la ruta
  server-side desde la sesión.
- El contrato Zod de `/api/pos/undo` es `.strict()` con dos campos
  (`transactionId`, `reason`): un body con `user_id`/`seller_id`/`store_id`/
  `created_at`/`role` se rechaza con 400 (probado en unit + E2E).
- Membresía activa y ámbito de tienda se verifican contra el registro.
- Denegación por defecto: identidad/tienda/rol/propiedad no verificables →
  `false`/excepción (fail-closed en todas las capas).

### 3.3 Autorización de administradores (requisito B) y superadmin

El nivel global usa `is_admin_check` (= `profiles.role IN ('admin',
'superadmin')`), la MISMA fuente de `is_admin()`/RLS — se conservó la
autoridad global EXPLÍCITA del sistema (superadmin de plataforma transversal,
misión organizaciones 2026-10-26) sin ampliarla: `manager` global NO existe
como alcance (doctrina de `src/lib/roles.ts`); el acceso de manager/encargado
siempre se resuelve por MEMBERSHIP de la tienda de la venta.

### 3.4 Excepción del cajero (requisito C) — implementación exacta

1. Propietario de la venta leído de la DB (`transactions.seller_id`).
2. `seller_id = actor` (estricto; NULL → denegado).
3. Rol real de cajero en ESA tienda (membership activa `clerk` — o nivel
   admin global que no exime la propiedad: semántica POS).
4. Antigüedad con reloj de PostgreSQL (`now()`), no del servidor de app ni
   del navegador.
5. Permitido solo si edad ≤ 300 s.
6. Fechas futuras (`created_at > now()`) e inconsistentes → denegado.
7. Ningún dato del body es fuente de verdad.
8. El toast/botón del POS (ahora 5 min, `POS_UNDO_WINDOW_MS`) es orientativo;
   la autorización es server-side.

### 3.5 Integridad de la operación (requisito D)

Se conservaron las diferencias funcionales void vs reverse (cuerpo de
`void_transaction` re-emitido idéntico salvo el MENSAJE del error de
política): estados y transiciones (guards `ERR_ALREADY_VOIDED` /
`ERR_INVALID_TRANSITION` + trigger de state machine), restauración de stock
por ítem con `conversion_factor` de variantes y exclusión de servicios /
items sin producto, movimientos `sale_void` con referencia, fecha efectiva
(`cancelled_at = COALESCE(p_operation_date, NOW())`), motivo obligatorio
(min 3), bloqueo `FOR UPDATE` como primera lectura + idempotencia
(`ERR_ALREADY_VOIDED` en segunda ejecución), auditoría `VOID_SALE` con
`metadata.operation='POS_UNDO'` y actor real, y el contrato de resultados
`{status:'success', transaction_id}` que consume la UI. La reversión
administrativa (`reverse_transaction_v2`, `sale_reverse`, `REVERSE_TRANSACTION_V2`
/ `ADMIN_REVERSE`) quedó INTACTA.

---

## 4. CIERRE DE LAS VÍAS DE ACCESO DIRECTO (§4 del encargo)

1. **Centralización:** todas las anulaciones POS van por
   `POST /api/pos/undo`; todas las reversiones administrativas por
   `POST /api/reverse`. Ninguna escritura de anulación/reversión de ventas
   queda en el navegador.
2. **POS Undo migrado** a la vía server-side (`useInvertDocument` rama sale
   → `apiFetch('/api/pos/undo')`; cero `supabase.rpc` de escritura en el
   hook).
3. **ACL retirada** (migración `20261207120100`):
   `REVOKE EXECUTE ON void_transaction(uuid, text, timestamptz, uuid) FROM
   PUBLIC, anon, authenticated` + `GRANT … TO service_role` (explícito,
   idempotente). Todos los consumidores fueron localizados antes (§2) y la
   transición probada en E2E (B8-VOID-014/015: llamada directa con JWT de
   cajero y de admin → denegada sin efectos).
4. Permisos mínimos conservados: `service_role` (ruta) y `postgres` (owner).
5. Las comprobaciones de la capa DB se mantienen (la RPC re-valida todo):
   otra vía interna no puede omitirlas.
6. `reverse_transaction_v2` permanece fuera del alcance del navegador
   (contrato histórico intacto).
7. **service_role NO sustituye la autorización:** la ruta valida sesión →
   actor → política (`can_pos_undo_transaction`) ANTES de ejecutar, y el
   actor procede de la sesión (nunca del body).
8. Demostrado que la llamada directa no autorizada fracasa incluso fuera de
   la interfaz (probes E2E con `fetch` directo a PostgREST).

**Estado de producción de la ACL:** la migración está VERSIONADA y
certificada en la base E2E aislada. **NO está aplicada a CostproBD de
producción** (restricción §8 — prohibido sin autorización expresa). Hasta su
aplicación, la RPC productiva conserva la ACL histórica PERO su cuerpo ya
ejecuta la política Nivel 1 (30 s hasta aplicar `20261207120000`; 300 s
después): la política no depende del botón; el cierre de ACL es reducción de
superficie (defensa en profundidad).

---

## 5. CAMBIOS EN LA INTERFAZ (§5 del encargo)

- **Cajero:** toast «Venta registrada — ¿Te equivocaste? Tienes 5 minutos
  para deshacerla.» con acción «Deshacer» durante `POS_UNDO_WINDOW_MS`
  (300 000 ms). Solo para operadores POS (`canUndoSaleInStore`).
- **Admin/manager/encargado:** mismo toast (venta propia) + botón
  «Revertir venta» en Historial para el flujo autorizado (Nivel 2, sin
  ventana) — sin cambios de gate (ya correctos).
- **Almacenero/costo/usuarios básicos:** sin controles de anulación/reversión
  (el toast no se ofrece; el botón «Revertir» está gated por
  `canAdminReverseSaleInStore`). La ocultación NO es la protección — la
  denegación server-side está probada por E2E con esos roles.
- Errores de autorización claros y sin tecnicismos: ventana expirada /
  venta ajena / rol POS requerido / venta ya anulada (códigos
  `ERR_UNDO_WINDOW_EXPIRED`, `ERR_NOT_SELLER`, `ERR_POS_ROLE_REQUIRED`,
  `ERR_ALREADY_VOIDED`).
- Estados de carga («Deshaciendo venta…»), prevención de doble clic
  (mutation de React Query), confirmación implícita del toast y motivo
  autogenerado del flujo existente preservados.
- **Sin `alert()`/`confirm()` nativos** (patrón sonner existente).

---

## 6. PRUEBAS (§7 del encargo) — clasificación CRITICAL

Clasificación según `.github/PULL_REQUEST_TEST_POLICY.md`: **CRITICAL**
(migraciones `supabase/migrations/**` + `src/app/api/**` + autorización) →
Security Gate SQL + TS Security + contract estático + BOLA + integración +
E2E crítico + suite aislada completa (filtro CI con el spec nuevo integrado).

### 6.1 Matriz de permisos E2E (base aislada, migraciones aplicadas)

| Rol real probado | POS Undo (Nivel 1) | Reversión (Nivel 2) | Evidencia |
|---|---|---|---|
| Admin global (sin membership) | ✅ 200 (venta propia, B8-VOID-008) | ✅ (REV-003/004 viajan por encargado; admin cubierto por reverse-sale-flow histórico) | spec |
| Superadmin | Cobertura por `is_admin_check` (misma función que admin; probado en unit PT-B8.1 y por el flujo histórico) | idem | unit + E2E indirecto |
| Manager (membership) | ✅ 200 (propia, B8-VOID-005 con rol encargado; manager comparte POS_UNDO_ROLES) | ✅ 200 (REV-004: manager EN tienda B) | spec |
| Encargado (membership) | ✅ 200 (propia) + 409 doble + 403 a 320 s | ✅ 200 (REV-003 venta ajena) | spec |
| Cajero / clerk | ✅ 200 propia inmediata · ✅ 200 a 290 s · ❌ 403 ajena · ❌ 403 a 320 s | ❌ 403 (REV-001) | spec |
| Almacenero / warehouse | ❌ 403 ERR_POS_ROLE_REQUIRED (venta propia) | ❌ 403 (REV-002) | spec |
| Costo (membership) | ❌ 403 (venta propia) | ❌ (boundary — mismo gate) | spec |
| Usuario básico (membership) | ❌ 403 (venta propia) | ❌ | spec |
| Sin membership | ❌ (estructural: no puede vender; probado vía cross-store REV-005) | ❌ 403 | spec |
| Membership inactiva/revocada | ❌ 403 (venta hecha antes de revocar) | ❌ | spec |

### 6.2 Pruebas específicas del cajero (checklist del encargo → evidencia)

1. Propia dentro del límite → permitido: **B8-VOID-001** (200, stock exacto,
   auditoría).
2. Venta ajena → denegado: **B8-VOID-002** (403 `ERR_NOT_SELLER`, sin
   efectos).
3. 299 s → permitido: **B8-VOID-007** (helper DB, reloj PostgreSQL: `true`).
4. Límite de 300 s exacto: **definido normativamente inclusivo** (edad ≤ 300
   s); certificado por bracketing determinista 299 s ✓ / 301 s ✗ contra el
   reloj de la DB (B8-VOID-007) — el instante exacto 300.000 s es
   inherentemente racico frente a la latencia de red, por eso se documenta
   como inclusivo y se prueba el bracket.
5. > 300 s (320 s) → denegado: **B8-VOID-004** (403
   `ERR_UNDO_WINDOW_EXPIRED` sin efectos) + **B8-VOID-006** (encargado:
   la ventana aplica a todo Nivel 1).
6. Fecha futura/manipulada → denegado: **B8-VOID-007** (helper: `false`) +
   **B8-VOID-009** (ruta: 403, venta queda completed).
7. Venta sin propietario verificable (`seller_id NULL`) → denegado por
   diseño (`seller_id IS NULL OR seller_id <> p_actor` — pin de regresión
   PT-B8.7; E2E del caso NULL cubierto por el pin de migración).
8. Cajero de otra tienda → denegado: membership se evalúa contra la tienda
   DE LA VENTA (cross-store **B8-REV-005**; el Nivel 1 cross-store es
   estructuralmente inalcanzable: no se puede vender donde no se es miembro).
9. Manipulación de `user_id`/`seller_id`/`store_id` → el contrato `.strict()`
   rechaza el body (400, unit + E2E no aplica por diseño del contrato); el
   actor es siempre la sesión (aserción de args en unit).
10. Llamada directa a la RPC desde sesión de cajero → **denegada por ACL**
    (**B8-VOID-014**, y también para admin: **B8-VOID-015**).

### 6.3 Aislamiento multitienda

- Usuario autorizado en tienda A operando venta de tienda B → 403
  (**B8-REV-005**; boundary + RPC).
- Usuario con distintos roles en distintas tiendas: encargado es
  `encargado` en A y `manager` en B; la decisión usa la membership de la
  tienda de la venta (**B8-REV-003** en A, **B8-REV-004** en B).
- Manipulación del `store_id` del payload: imposible por contrato (no existe
  el campo).
- Venta ajena dentro de la misma tienda → 403 para cajero (**B8-VOID-002**);
  permitida SOLO en Nivel 2 (**B8-REV-003**).
- Membresía revocada → 403 (**B8-VOID-013**).
- Ninguna operación denegada modificó ventas, stock ni auditoría (asserts de
  estado y stock en cada denegación).

### 6.4 Integridad de ventas e inventario

- Anulación válida: stock restaurado EXACTO (100 → 97 → 100, B8-VOID-001) +
  movimiento `sale_void` único.
- Reversión válida: `units_restored` exacto + stock inicial (B8-REV-003/004).
- Doble ejecución: 409 `ERR_ALREADY_VOIDED` sin doble restauración
  (B8-VOID-005: 1 movimiento por venta).
- Reversión de venta ya anulada: idempotencia histórica de V2 (E2E-REV-004
  del spec reverse-sale-flow) — sin cambios.
- Estados no elegibles: guards `ERR_INVALID_TRANSITION` (pin PT-B8.7).
- Auditoría con actor real: `VOID_SALE/POS_UNDO` con `user_id` = cajero
  (B8-VOID-001) y `REVERSE_TRANSACTION_V2/ADMIN_REVERSE` con `user_id` =
  encargado (B8-REV-003). Sin duplicados de navegador (PILOT-008 eliminó el
  insert duplicado `sale_voided`).

### 6.5 Gates ejecutados

TypeScript (`tsc --noEmit`) · ESLint · Vitest unit+integration (suites de la
misión + colaterales) · pruebas de ruta funcionales (handler real con mocks)
· pin de migraciones (iteration-14 actualizado a 300 s) · UI Supabase Gate
(AST) · allowlist · TS Security · SEC-003 (route auth) · BOLA · contract
estático · writers · CP-BRA-001 estático · SQL estático · Build · **E2E
aislado (filtro CI + `b8-void-policy`)** · net-zero (data-hygiene-guard).
Resultados numéricos en WORKLOG.md.

---

## 7. MIGRACIONES Y PRODUCCIÓN (§8 del encargo) — ESTADO SIN AMBIGÜEDAD

| Migración | Contenido | E2E aislado | Producción (CostproBD) |
|---|---|---|---|
| `20261207120000_b8_policy_c_pos_undo_300s.sql` | Ventana 300 s + guard fecha futura + mensaje de política | **APLICADA y certificada** (replay idempotente por hash; manifiesto `audit-evidence/INFRA-011/e2e-migrations-manifest.json` regenerado — `--check` MATCH) | **APLICADA 2026-12-07 11:12 UTC y VERIFICADA 19/19 PASS** (script gobernado `scripts/b8-apply-prod.mjs`, autorización expresa del propietario §1/§9; libro §11g fila 93) |
| `20261207120100_b8_close_direct_void_transaction.sql` | `REVOKE EXECUTE void_transaction FROM PUBLIC, anon, authenticated` (+ `GRANT service_role` explícito) | **APLICADA y certificada** (probes directos denegados) | **APLICADA 2026-12-07 11:50 UTC y VERIFICADA 14/14 PASS** tras el deploy del PR #1804 (merge `a72dcf757`, Vercel Production READY; libro §11g fila 94) |

- **Aplicación productiva realizada con el mecanismo gobernado del
  repositorio** (Management API + `NOTIFY pgrst reload`, guard CP-INFRA-019
  con doble flag, pre-verificación del estado EXACTO esperado con rechazo
  controlado, post-verificación con privilegios EFECTIVOS y sondas no
  mutantes). Evidencia: `audit-evidence/ADNEGOCIO-SEC-B8-VOID-POLICY-C/prod-apply/`.
- Revisión de producción en modo **exclusivamente lectura** ANTES de la
  ejecución: NO se realizó ninguna escritura, sonda de escritura ni prueba
  con datos comerciales en ninguna fase de la misión.
- Migraciones **idempotentes** (`CREATE OR REPLACE` + `REVOKE`/`GRANT`),
  sin DDL destructivo, permisos mínimos.
- ACL y definiciones ANTES/DESPUÉS capturadas en este expediente (§2 y
  comentarios de la migración 2: proacl
  `{postgres,authenticated,service_role}` → `{postgres,service_role}` —
  verificado EN VIVO con `has_function_privilege`).
- Aplicación y rollback probados en la base E2E aislada (replay + los
  propios specs; rollback = re-emitir cuerpos de `20261027120000` §3 y
  `20261020000001` §PARTE 4 + `GRANT EXECUTE … TO authenticated`).

## 8. RIESGOS RESIDUALES (ACTUALIZADO tras el cierre productivo)

1. ~~**Producción sin migrar**~~ — **RESUELTO (07/12/2026):** ambas
   migraciones aplicadas y verificadas en CostproBD (ventana 300 s efectiva
   con sonda conductual; ACL cerrada con PUBLIC/anon/authenticated sin
   EXECUTE efectivo y probe PostgREST 42501). Los clientes con bundles JS
   obsoletos en caché que aún intenten la RPC directa reciben una denegación
   segura sin efectos; al recargar obtienen el flujo nuevo por
   `/api/pos/undo`.
2. **Ventana exacta 300.000 s:** inherentemente racica frente a latencia;
   definida inclusiva y certificada por bracketing (299 ✓/301 ✗) contra el
   reloj de la DB.
3. **Mensajes de error de la ruta:** la derivación granular (venta ajena /
   ventana / rol) usa el reloj de la app para ESCOGER el mensaje cuando el
   boundary ya denegó; un desfase de reloj grande entre app y DB podría
   etiquetar un 403 con el motivo «rol» en lugar de «ventana». La DECISIÓN
   nunca depende de ese reloj (siempre es la del helper DB).
4. **Superadmin:** cubierto por `is_admin_check` en DB y por
   `isAdminLevel` en UI (misiones organizaciones); su POS Undo exige venta
   propia como a todos (semántica POS) — documentado, sin cambio de
   comportamiento.

## 9. PLAN DE REVERSIÓN TÉCNICA

1. Revertir el merge/PR (código: ruta, hook, UI, tests, docs).
2. DB (con autorización): re-emitir `can_pos_undo_transaction` con
   `INTERVAL '30 seconds'` y sin guard de futuro (cuerpo de
   `20261027120000` §3) y `void_transaction` de `20261020000001` §PARTE 4;
   restaurar ACL con `GRANT EXECUTE … TO authenticated` (y `PUBLIC` si se
   desea el estado residual histórico exacto).
3. El replay E2E se regenera (`build-migrations-replay.mjs`) y los specs
   B-8 se retiran del filtro CI.
4. Sin datos que revertir: la política no muta histórico (solo autoriza
   operaciones futuras).

## 10. TRAZABILIDAD COMPLETA (resumen de archivos)

- Migraciones: `supabase/migrations/20261207120000_…300s.sql`,
  `supabase/migrations/20261207120100_…close_direct_void_transaction.sql`.
- Ruta server-side: `src/app/api/pos/undo/route.ts` (delgada) +
  `src/server/pos-undo/{contracts.ts,service.ts}` (server-only, guard
  runtime anti-navegador).
- Cliente: `src/hooks/api/useDocumentActions.ts` (rama sale →
  `/api/pos/undo`), `src/components/views/terminal/views/pos/usePOSCheckout.ts`
  (toast 5 min + errores), `src/lib/roles.ts`
  (`POS_UNDO_WINDOW_SECONDS=300`/`POS_UNDO_WINDOW_MS` + doctrina).
- Tests: `src/__tests__/api/pos-undo-route.test.ts` (nuevo),
  `src/__tests__/integration/iteration-14-b8-modelo-c.test.ts`
  (actualizado: PT-B8.7/8/9 nuevas),
  `e2e/flows/b8-void-policy.spec.ts` (nuevo, 21 escenarios), filtro CI
  `.github/workflows/e2e-isolated.yml` (+`b8-void-policy`).
- Docs: `STATE-MACHINES.md` §4, catálogo POS-007, manifiesto
  (`business-rules-manifest.json`), `knowledge/help/04-configuracion/roles-y-permisos.md`,
  `01-tutoriales/02-primera-venta.md`, `03-inventario/flujo-punto-de-venta.md`,
  `02-como-hacer/11-como-ver-historial-ventas.md`.
- Expediente: este documento + `WORKLOG.md`. Worklog raíz:
  `worklog/07122026-b8-anulacion-ventas.md`.
