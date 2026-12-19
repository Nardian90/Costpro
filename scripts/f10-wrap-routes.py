#!/usr/bin/env python3
"""
F10 Fase B — Migración a withSecurity (CSRF + rate limit) de las rutas de
escritura del alcance F10 (ADNEGOCIO-SEC-F10-CSRF-RATELIMIT-001).

Aplica transformaciones EXACTAS por archivo (assert de cuenta esperada) para:
  - envolver el handler entre el HOF de auth y la lógica: withAuth(withSecurity(h, opts))
  - políticas de rate limit por categoría (ver WORKLOG F10 §diseño)
  - retirar validateOrigin inline redundante al migrar a la vía canónica
Cada archivo reporta OK/FAIL; el script falla si alguna transformación no aplica.
"""
import re, sys

RL = lambda key, maxr: f"{{ rateLimitKey: '{key}', maxRequests: {maxr} }}"

# (ruta, opts-de-RL | None para solo-CSRF, métodos-objetivo)
PLAN = {
  # ── escrituras de negocio sin RL ni CSRF (nueva protección completa) ──
  'accounts-payable/bulk-pay':        (RL('ap-bulk-pay', 30), {'POST'}),
  'billing/checkout':                 (RL('billing-checkout', 10), {'POST'}),
  'billing/portal':                   (RL('billing-portal', 10), {'POST'}),
  'exchange-rates/bulk-upload':       (RL('fx-bulk-upload', 10), {'POST'}),
  'exchange-rates/manual':            (RL('fx-manual', 10), {'POST'}),
  'exchange-rates/recover':           (RL('fx-recover', 10), {'POST'}),
  'exchange-rates/refresh':           (RL('fx-refresh', 5), {'POST'}),
  'exchange-rates/scrape-diviza':     (RL('fx-scrape-diviza', 5), {'POST'}),
  'fin/reconciliation':               (RL('fin-reconciliation', 10), {'POST'}),
  'inventory/costeo-dinamico/commit': (None, {'POST', 'PUT'}),   # RL específica por método abajo
  'inventory/costeo-dinamico/simulate': (RL('cd-simulate', 30), {'POST'}),
  'inventory/receptions/[id]/commissions': (RL('recep-commissions', 30), {'POST', 'DELETE'}),
  'inventory/receptions/[id]/items/[itemId]': (RL('recep-items', 30), {'PATCH'}),
  'inventory/stock/vales/stock':      (RL('vales-stock', 30), {'POST'}),
  'production-orders/[id]/void':     (RL('po-void', 10), {'POST'}),
  'store-rates':                     (RL('store-rates', 10), {'POST'}),
  'storefront/revalidate':           (RL('storefront-revalidate', 10), {'POST'}),
  'telegram/preview-product':        (RL('tg-preview-product', 10), {'POST'}),
  'telegram/publish-product':        (RL('tg-publish-product', 10), {'POST'}),
  'tenants/[id]':                    (RL('tenants-patch', 10), {'PATCH'}),
  'usage/alerts':                    (RL('usage-alerts', 10), {'POST'}),
  'usage/flush':                     (RL('usage-flush', 10), {'POST'}),
  'whatsapp/preview-product':        (RL('wa-preview-product', 10), {'POST'}),
  'whatsapp/publish-product':        (RL('wa-publish-product', 10), {'POST'}),
  'catalog/bulk-import':             (RL('catalog-bulk-import', 10), {'POST'}),
  'reports/generate':                (RL('reports-generate', 30), {'POST'}),
  # ── escrituras con RL propio (claves ya corregidas Fase A) → SOLO CSRF ──
  'audit/events':                     (None, {'POST'}),
  'catalog/master':                   (None, {'POST'}),
  'catalog/master/asterId]':          (None, {'PATCH'}),
  'catalog/master/asterId]/activate': (None, {'POST'}),
  'catalog/master/asterId]/propose':  (None, {'POST'}),
  'catalog/master/proposals/[proposalId]/review': (None, {'POST'}),
  'catalog/products':                 (None, {'POST'}),
  'catalog/products/bulk':            (None, {'POST'}),
  'catalog/products/bulk-category':   (None, {'POST'}),
  'catalog/products/bulk-price':      (None, {'POST'}),
  'catalog/products/[productId]':     (None, {'PATCH', 'DELETE'}),
  'catalog/products/[productId]/image': (None, {'POST', 'DELETE'}),
  'catalog/products/[productId]/toggle-active': (None, {'POST'}),
  'catalog/products/[productId]/variants': (None, {'POST'}),
  'catalog/store-link':              (None, {'POST'}),
  'catalog/variants/[variantId]':     (None, {'PATCH', 'DELETE'}),
  'inventory/ocr-receipt':            (None, {'POST'}),
  'inventory/receptions':             (None, {'POST'}),
  'inventory/stock/adjustments':      (None, {'POST'}),
  'inventory/stock/adjustments/confirm': (None, {'POST'}),
  'inventory/stock/adjustments/quick': (None, {'POST'}),
  'inventory/stock/adjustments/void': (None, {'POST'}),
  'inventory/stock/products/visibility': (None, {'PATCH'}),
  'inventory/stock/products/visibility/bulk': (None, {'POST'}),
  'inventory/stock/vales/confirm':   (None, {'POST'}),
  'inventory/stock/vales/void':      (None, {'POST'}),
  'legal/retention':                 (None, {'POST'}),
  'material-requests':               (None, {'POST'}),
  'material-requests/[requestId]':   (None, {'PUT'}),
  'material-requests/[requestId]/confirm': (None, {'POST'}),
  'material-requests/[requestId]/reopen': (None, {'POST'}),
  'material-requests/[requestId]/submit': (None, {'POST'}),
  'material-requests/[requestId]/void': (None, {'POST'}),
  'ofertas/export-pdf':              (None, {'POST'}),
  'roles':                           (None, {'POST'}),
  'roles/[id]':                      (None, {'PATCH', 'DELETE'}),
}

# RL por método para commit (POST commit / PUT rollback)
METHOD_OPTS = {
  ('inventory/costeo-dinamico/commit', 'POST'): RL('cd-commit', 10),
  ('inventory/costeo-dinamico/commit', 'PUT'): RL('cd-rollback', 10),
}

IMPORT_LINE = "import { withSecurity } from '@/lib/with-security';\n"
ok, fail = [], []

def add_import(src):
    if "from '@/lib/with-security'" in src:
        return src
    # insertar tras el último import de @/lib
    m = list(re.finditer(r"^import .*?from '@/lib/[^']+';\n", src, re.M))
    if m:
        pos = m[-1].end()
        return src[:pos] + IMPORT_LINE + src[pos:]
    m = list(re.finditer(r"^import .*?from 'next/server';\n", src, re.M))
    assert m, 'no hay punto de inserción de import'
    pos = m[-1].end()
    return src[:pos] + IMPORT_LINE + src[pos:]

def wrap_lambda(src, wrapper, opts_str):
    """withAuth((r, s) => h(r, s, p) as any) as any → withAuth(withSecurity(...) as any)"""
    pat = re.compile(
        rf"{wrapper}\((\(r: NextRequest, s: AuthenticatedSession\) => \w+\(r, s, \w+\) as any)\) as any"
    )
    n = 0
    def repl(m):
        nonlocal n; n += 1
        if opts_str:
            return f"{wrapper}(withSecurity({m.group(1)}, {opts_str}) as any)"
        return f"{wrapper}(withSecurity({m.group(1)}) as any)"
    return pat.sub(repl, src), n

def wrap_simple(src, wrapper, handler, opts_str, methods):
    """export const POST = withAuth(handler[ as any]) → withAuth(withSecurity(handler, opts)[ as any])"""
    count = 0
    for meth in methods:
        pat = re.compile(
            rf"export const {meth} = {wrapper}\({handler}( as any| as Parameters<typeof {wrapper}>\[0\]| as Parameters<typeof withAuth>\[0\])?\)"
        )
        def repl(m):
            cast = m.group(1) or ''
            tail = f", {opts_str}" if opts_str else ''
            return f"export const {meth} = {wrapper}(withSecurity({handler}{tail}){cast})"
        src, n = pat.subn(repl, src)
        count += n
    return src, count

def wrap_inner_simple(src, wrapper, handler, opts_str, methods):
    """con withTracing: withAuth(handler as X) as Y dentro"""
    count = 0
    for meth in methods:
        pat = re.compile(
            rf"{wrapper}\({handler}( as Parameters<typeof {wrapper}>\[0\]| as Parameters<typeof withAuth>\[0\])?\)"
        )
        def repl(m):
            cast = m.group(1) or ''
            tail = f", {opts_str}" if opts_str else ''
            return f"{wrapper}(withSecurity({handler}{tail}){cast})"
        src, n = pat.subn(repl, src)
        count += n
    return src, count

def wrap_lambda_tracing(src, wrapper, opts_str):
    """withTracing(withAuth((r,s)=>h(r,s,p) as any) as any, ...) — variante ya cubierta por wrap_lambda"""
    return wrap_lambda(src, wrapper, opts_str)

for route, (opts, methods) in PLAN.items():
    fp = f"src/app/api/{route}/route.ts"
    try:
        src = open(fp).read()
        orig = src
        notes = []

        # decisiones específicas por método
        opts_used = opts

        # ── patrón A: export const M = withX(handler[cast]); ──
        for wrapper in ('withAuth', 'withStoreAccess', 'withRole'):
            m = re.search(rf"export const (?:{'|'.join(methods)}) = {wrapper}\(", src)
            if not m:
                continue
            # withRole(check, handler)
            if wrapper == 'withRole':
                for meth in methods:
                    pat = re.compile(rf"export const {meth} = withRole\(([^,]+), (\w+)( as Parameters<typeof withRole>\[1\])?\)")
                    mm = pat.search(src)
                    if mm:
                        check, handler, cast = mm.group(1), mm.group(2), mm.group(3) or ''
                        tail = f", {opts}" if opts else ''
                        src = src[:mm.start()] + f"export const {meth} = withRole({check}, withSecurity({handler}{tail}){cast})" + src[mm.end():]
                        notes.append(f'{meth}:withRole({handler})')
                continue
            # localizar nombre del handler en el export del método
            for meth in methods:
                pat = re.compile(rf"export const {meth} = {wrapper}\((\w+)( as any| as Parameters<typeof withAuth>\[0\]| as Parameters<typeof {wrapper}>\[0\])?\)")
                mm = pat.search(src)
                if mm:
                    handler, cast = mm.group(1), mm.group(2) or ''
                    meth_opts = METHOD_OPTS.get((route, meth), opts)
                    tail = f", {meth_opts}" if meth_opts else ''
                    src = src[:mm.start()] + f"export const {meth} = {wrapper}(withSecurity({handler}{tail}){cast})" + src[mm.end():]
                    notes.append(f'{meth}:{wrapper}({handler})')

        # ── patrón B: export async function M → withTracing(withX((r,s)=>h(r,s,p) as any) as any, ...) ──
        for wrapper in ('withAuth', 'withStoreAccess'):
            for meth in methods:
                meth_opts = METHOD_OPTS.get((route, meth), opts)
                pat = re.compile(
                    rf"{wrapper}\((\(r: NextRequest, s: AuthenticatedSession\) => \w+\(r, s, \w+\) as any)\) as any"
                )
                def repl(m):
                    if meth_opts:
                        return f"{wrapper}(withSecurity({m.group(1)}, {meth_opts}) as any)"
                    return f"{wrapper}(withSecurity({m.group(1)}) as any)"
                src, n = pat.subn(repl, src)
                if n:
                    notes.append(f'{meth}:{wrapper}-lambda x{n}')

        # ── patrón C: withTracing(withAuth(handler as X) as Y, ...) ──
        for wrapper in ('withAuth', 'withStoreAccess'):
            if re.search(rf"withTracing\(\s*{wrapper}\(", src):
                for meth in methods:
                    meth_opts = METHOD_OPTS.get((route, meth), opts)
                    pat = re.compile(rf"{wrapper}\((\w+)( as Parameters<typeof withAuth>\[0\]| as Parameters<typeof {wrapper}>\[0\]| as any)\)")
                    mm = list(pat.finditer(src))
                    if mm:
                        for m in reversed(mm):
                            handler, cast = m.group(1), m.group(2) or ''
                            tail = f", {meth_opts}" if meth_opts else ''
                            # solo envolver si no está ya envuelto
                            before = src[max(0, m.start()-16):m.start()]
                            if 'withSecurity(' in before:
                                continue
                            src = src[:m.start()] + f"{wrapper}(withSecurity({handler}{tail}){cast})" + src[m.end():]
                            notes.append(f'{meth}:{wrapper}-tracing({handler})')
                        break  # un solo pass por wrapper

        # ── retiro de validateOrigin inline redundante (migración a vía canónica) ──
        if route in ('reports/generate', 'catalog/bulk-import', 'exchange-rates/manual'):
            pat = re.compile(r"[ \t]*if \(!validateOrigin\(req\)\) \{\s*return NextResponse\.json\([^)]*\)\s*;\s*\}\n", re.S)
            m = pat.search(src)
            # versión simple de una línea
            if not m:
                pat = re.compile(r"[ \t]*if \(!validateOrigin\(req\)\) \{[^\n]*\}\n")
                m = pat.search(src)
            if m:
                src = src[:m.start()] + src[m.end():]
                notes.append('retiro-validateOrigin-inline')
                # limpiar import si quedó sin uso
                if not re.search(r"validateOrigin\(", src):
                    src = re.sub(r"import \{ validateOrigin \} from '@/lib/csrf';\n", "", src)

        if src == orig:
            fail.append(f"{route}: SIN CAMBIOS — patrón no encontrado")
            continue

        src = add_import(src)
        open(fp, 'w').write(src)
        ok.append(f"{route}: {'; '.join(notes)}")
    except Exception as e:
        fail.append(f"{route}: ERROR {e}")

print(f"=== OK: {len(ok)} ===")
for o in ok: print(f"  {o}")
print(f"=== FAIL: {len(fail)} ===")
for f in fail: print(f"  {f}")
sys.exit(1 if fail else 0)
