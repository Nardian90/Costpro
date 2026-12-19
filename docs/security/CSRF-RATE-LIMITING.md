# CSRF y Rate Limiting — Configuración y políticas (F10)

**Misión:** ADNEGOCIO-SEC-F10-CSRF-RATELIMIT-001 · 2026-12-19 · ROADMAP ARCH-CTR-F10.

Este documento define el modelo de controles de CSRF y rate limiting de las rutas API de CostPro, sus políticas por categoría, las exclusiones vigentes y su operación. Es la referencia de configuración para despliegue y para cualquier ruta nueva.

---

## 1. Modelo de autenticación y aplicabilidad del CSRF

La API se autentica **exclusivamente** con `Authorization: Bearer <JWT Supabase>` validado server-side (`src/lib/auth.ts`; SEC-024 retiró el fallback por cookies). En este modelo un atacante cross-site **no puede** hacer que el navegador adjunte la cabecera de autorización, por lo que el control CSRF opera como **defensa en profundidad**:

- protege contra recorridos futuros con credenciales ambientales (cookies),
- bloquea peticiones cross-site que porten el token por otros medios,
- endurece el perímetro con validación de `Origin`/`Referer`/`Sec-Fetch-Site`.

La regla para toda escritura nueva: **usar `withSecurity`** (helper canónico). Si el handler necesita una clave de límite específica, pasar `rateLimitKey`; si gestiona su propio rate limit, envolver solo con CSRF (`withSecurity(handler)`).

```ts
// Patrón canónico (F10):
import { withSecurity } from '@/lib/with-security';
export const POST = withAuth(withSecurity(postHandler, {
  rateLimitKey: 'dominio:accion',   // clave por usuario: `${key}:${session.user.id}`
  maxRequests: 10,                  // 10/min por defecto para escrituras
}));
```

## 2. Rate limiting — mecanismo y distribución

`src/lib/rate-limit.ts` — cadenas de almacenamiento en orden:

1. **Upstash Redis** — solo si `UPSTASH_REDIS_REST_URL/TOKEN` están configurados (opcional; no forma parte de la infraestructura del proyecto).
2. **PostgreSQL (Supabase)** — almacén compartido por defecto: tabla `rate_limit_buckets` + RPC atómica `rate_limit_take` (UPSERT). **Distribuido entre todos los procesos/instancias** (serverless incluido).
3. **Memoria local** — último recurso por instancia, sujeta a la política de fallo.

**Política de fallo:** `failMode: 'open'` (por defecto — disponibilidad; aviso en logs + contador local) · `failMode: 'closed'` (autenticación/seguridad: deniega 429 — usado p. ej. en supervisor-check).

**Identidad de limitación:** la clave de TODA ruta autenticada se deriva de `session.user.id` (fuente confiable extraída server-side). Las cabeceras de IP (`X-Forwarded-For`, `X-Real-IP`) **no** forman parte de claves de rutas autenticadas (F10): son rotables por el cliente y evadían el límite; además aislar por usuario evita que varias personas legítimas tras una misma salida de red compartan cuota. La IP queda como identidad de FALLBACK únicamente en rutas anónimas documentadas (§5).

Respuesta al superar el límite: `429` con `createApiError('RATE_LIMITED')` + cabeceras `Retry-After`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`.

## 3. Políticas por categoría (valores vigentes)

| Categoría | Límite por usuario | Rutas (representativas) |
|---|---|---|
| Escritura estándar | 10/min | billing/checkout, billing/portal, exchange-rates (manual, recover), fin/reconciliation, production-orders/void, store-rates, storefront/revalidate, telegram/whatsapp preview+publish, tenants PATCH, usage/alerts, usage/flush, catalog/bulk-import, costeo-dinamico commit/rollback, roles, material-requests, catálogo, inventario |
| Operación costosa o iterativa | 30/min | costeo-dinamico/simulate, recepciones commissions/items, vales/stock, reports/generate, exchange-rates/bulk-upload |
| Scraping externo (BCC/Diviza) | 5/min | exchange-rates/refresh, exchange-rates/scrape-diviza |
| Cuota por plan (tenant) | 5/50/500 por plan | stores/bulk (tenant-limiter, clave por usuario+plan) |
| Rutas públicas | por IP | storefront/[slug] GET — 60/min (CP-SEC-027) |
| Autenticación/seguridad | fail-closed | supervisor-check (5/min, failMode closed) |

Las baterías de tests legítimas que excedan un límite deben (a) mockear `@/lib/rate-limit` en tests unitarios de lógica de negocio (patrón sync-batch/telegram), o (b) justificar un ajuste de POLÍTICA — nunca relajar la aserción del control.

## 4. Exclusiones vigentes (mínimas, verificadas, replicadas en el gate)

| Ruta | Motivo | Protección alternativa |
|---|---|---|
| `POST /api/billing/webhook` | CSRF N/A: credencial no ambiental | Firma HMAC de Stripe (`verifyWebhookSignature`) |
| `POST /api/telegram/webhook` | CSRF N/A: credencial no ambiental | Secret token fail-closed (SEC-TS-03 H6) |
| `POST /api/exchange-rates` | Stub 410 GONE inerte (no muta estado) | Auth Bearer |
| `GET /api/cron/*` (×5, mutantes) | Bearer de servicio (CRON_SECRET / x-vercel-signature) | Credencial no ambiental; emisor interno |

Estas exclusiones viven en `CSRF_EXEMPT` dentro de `scripts/ci-gate-ts-checks.js` (checks 6 y 7) — toda nueva exclusión exige editar esa lista con justificación en comentario.

## 5. Limitaciones documentadas

- Rutas anónimas (`storefront/[slug]` GET, `logs` anónimo): la única identidad disponible es la IP (XFF) — rotarla evade el bucket anónimo; aceptado y documentado (no hay identidad mejor sin sesión).
- En local sin BD el limitador degrada a fail-open por proceso (no distribuido) — comportamiento de desarrollo, no de producción.
- El gate de cobertura es por ARCHIVO (como los checks 4/5): un archivo con `withSecurity` en un método satisface el check para el archivo; la revisión de PR debe verificar métodos nuevos.

## 6. Configuración requerida

| Variable | Uso | Nota |
|---|---|---|
| `NEXTAUTH_URL` (o `NEXT_PUBLIC_APP_URL`) | Origen propio para `validateOrigin` | **Obligatorio en producción**; si falta, validateOrigin fail-closed (bloquea peticiones con Origin) |
| `CSRF_ALLOWED_DOMAINS` | Dominios extra (coma-separados): exactos (`costpro4.vercel.app`), sufijo (`.space-z.ai`), prefijo-comodín (`costpro-*.vercel.app`) | El entorno de preview (`.space-z.ai`) también está permitido por sufijo EXACTO en código (F10) |
| `UPSTASH_REDIS_REST_URL/TOKEN` | Opcional — Redis distribuido | Sin configurar, el almacén compartido es PostgreSQL |

`localhost`/`127.0.0.1` solo se aceptan en desarrollo (`NODE_ENV !== 'production'`).

## 7. Gates de CI

`scripts/ci-gate-ts-checks.js` (workflow `security-gate.yml`, corre en cada PR que toque `src/app/api/**`):

- **Check 6** — toda escritura debe aplicar CSRF (`withSecurity` o `validateOrigin`).
- **Check 7** — toda escritura debe tener rate limiting (`rateLimitKey`, `rateLimit` propio o `checkTenantRateLimit`).

Ambos fallan fail-closed ante deuda nueva. Baterías dedicadas: `src/__tests__/lib/f10-security-controls.test.ts` (helpers), `src/__tests__/integration/f10-material-requests-csrf.test.ts` (ruta real), `e2e/f10-csrf-ratelimit.spec.ts` (servidor real aislado).
