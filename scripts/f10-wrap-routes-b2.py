#!/usr/bin/env python3
"""F10 Fase B2 — Patrones restantes: cast externo (wrapper(handler) as any),
rutas [masterId] (nombre real), withRole anidado y ocr-receipt."""
import re, sys

RL = lambda key, maxr: f"{{ rateLimitKey: '{key}', maxRequests: {maxr} }}"
IMPORT = "import { withSecurity } from '@/lib/with-security';\n"
ok, fail = [], []

def add_import(src):
    if "from '@/lib/with-security'" in src:
        return src
    m = list(re.finditer(r"^import .*?from '@/lib/[^']+';\n", src, re.M))
    if not m:
        m = list(re.finditer(r"^import .*?from 'next/server';\n", src, re.M))
    if not m:
        m = list(re.finditer(r"^import .*?from 'zod';\n", src, re.M))
    assert m, 'sin punto de inserción'
    pos = m[-1].end()
    return src[:pos] + IMPORT + src[pos:]

def apply(fp, transformations, rl_opts):
    """transformations: lista de (regex, repl) con conteo esperado."""
    src = open(fp).read()
    if 'withSecurity(' in src:
        ok.append(f'{fp}: YA-envuelto (skip)')
        return
    orig = src
    notes = []
    for pattern, repl, expected in transformations:
        src, n = re.subn(pattern, repl, src)
        if expected and n != expected:
            raise AssertionError(f'{pattern[:50]}... aplicó {n} veces (esperado {expected})')
        if n:
            notes.append(f'{pattern[:24].strip()}x{n}')
    if src == orig:
        raise AssertionError('sin cambios')
    src = add_import(src)
    open(fp, 'w').write(src)
    ok.append(f'{fp}: {"; ".join(notes)}')

LAMBDA = r"(\(r: NextRequest, s: AuthenticatedSession\) => \w+\(r, s, \w+\) as any)\) as any"

# ── rutas [masterId] (nombre REAL del directorio) ──
MASTER = 'src/app/api/catalog/master/[masterId]'
apply(f'{MASTER}/route.ts', [
    (rf"withAuth\({LAMBDA}", r"withAuth(withSecurity(\1) as any)", 1),
], None)
apply(f'{MASTER}/activate/route.ts', [
    (rf"withStoreAccess\({LAMBDA}", r"withStoreAccess(withSecurity(\1) as any)", 1),
], None)
apply(f'{MASTER}/propose/route.ts', [
    (rf"withAuth\({LAMBDA}", r"withAuth(withSecurity(\1) as any)", 1),
], None)

# ── patrón cast externo: withStoreAccess(h) as any ──
CAST_OUT_STORE = [
    (r"withStoreAccess\(postHandler\) as any", "withStoreAccess(withSecurity(postHandler{OPTS})) as any", 1),
]
CAST_OUT_STORE_PATCH = [
    (r"withStoreAccess\(patchHandler\) as any", "withStoreAccess(withSecurity(patchHandler{OPTS})) as any", 1),
]

def cast_out(route, handler_shape, opts, wrapper='withStoreAccess'):
    fp = f'src/app/api/{route}/route.ts'
    src = open(fp).read()
    pat = f"{wrapper}({handler_shape}) as any"
    if 'withSecurity(' in src:
        ok.append(f'{route}: YA-envuelto (skip)')
        return
    assert pat in src, f'{route}: patrón "{pat}" no encontrado'
    tail = f", {opts}" if opts else ''
    src = src.replace(pat, f"{wrapper}(withSecurity({handler_shape}{tail})) as any")
    src = add_import(src)
    open(fp, 'w').write(src)
    ok.append(f'{route}: {wrapper}({handler_shape}) wrap')

for route, opts in [
    ('catalog/master', None),
    ('catalog/products', None),
    ('catalog/products/bulk', None),
    ('catalog/products/bulk-category', None),
    ('catalog/products/bulk-price', None),
    ('catalog/store-link', None),
    ('inventory/receptions', None),
    ('inventory/stock/adjustments', None),
    ('inventory/stock/adjustments/confirm', None),
    ('inventory/stock/adjustments/quick', None),
    ('inventory/stock/adjustments/void', None),
    ('inventory/stock/products/visibility/bulk', None),
    ('inventory/stock/vales/confirm', None),
    ('inventory/stock/vales/void', None),
    ('material-requests', None),
    ('inventory/costeo-dinamico/simulate', RL('cd-simulate', 30)),
    ('inventory/stock/vales/stock', RL('vales-stock', 30)),
]:
    cast_out(route, 'postHandler', opts)

cast_out('inventory/stock/products/visibility', 'patchHandler', None)

# ── withAuth cast externo (commissions, items, ocr-receipt) ──
for route, handler, opts in [
    ('inventory/receptions/[id]/commissions', 'postHandler', RL('recep-commissions', 30)),
    ('inventory/receptions/[id]/items/[itemId]', 'patchHandler', RL('recep-items', 30)),
]:
    fp = f'src/app/api/{route}/route.ts'
    src = open(fp).read()
    pat = f"withAuth({handler}) as any"
    assert pat in src, f'{route}: {pat} no encontrado'
    tail = f", {opts}" if opts else ''
    src = src.replace(pat, f"withAuth(withSecurity({handler}{tail})) as any")
    src = add_import(src)
    open(fp, 'w').write(src)
    ok.append(f'{route}: withAuth({handler}) wrap')

# commissions DELETE (deleteHandler) — mismo archivo
fp = 'src/app/api/inventory/receptions/[id]/commissions/route.ts'
src = open(fp).read()
if 'withSecurity(deleteHandler' not in src:
    pat = "withAuth(deleteHandler) as any"
    assert pat in src
    src = src.replace(pat, "withAuth(withSecurity(deleteHandler, { rateLimitKey: 'recep-commissions', maxRequests: 30 })) as any")
    open(fp, 'w').write(src)
    ok.append('commissions: DELETE wrap')

# ocr-receipt: withAuth(postHandler as any) as any
fp = 'src/app/api/inventory/ocr-receipt/route.ts'
src = open(fp).read()
pat = "withAuth(postHandler as any) as any"
assert pat in src, 'ocr-receipt: patrón no encontrado'
src = src.replace(pat, "withAuth(withSecurity(postHandler) as any) as any")
src = add_import(src)
open(fp, 'w').write(src)
ok.append('ocr-receipt wrap')

# ── costeo-dinamico/commit: POST + PUT con RL por método ──
fp = 'src/app/api/inventory/costeo-dinamico/commit/route.ts'
src = open(fp).read()
assert "withStoreAccess(postHandler) as any" in src and "withAuth(rollbackHandler) as any" in src
src = src.replace(
    "withStoreAccess(postHandler) as any",
    "withStoreAccess(withSecurity(postHandler, { rateLimitKey: 'cd-commit', maxRequests: 10 })) as any")
src = src.replace(
    "withAuth(rollbackHandler) as any",
    "withAuth(withSecurity(rollbackHandler, { rateLimitKey: 'cd-rollback', maxRequests: 10 })) as any")
src = add_import(src)
open(fp, 'w').write(src)
ok.append('costeo-commit: POST+PUT wrap')

# ── legal/retention: withRole dentro de withTracing ──
fp = 'src/app/api/legal/retention/route.ts'
src = open(fp).read()
pat = "withRole('admin', retentionHandler)"
assert pat in src, 'legal/retention: patrón no encontrado'
src = src.replace(pat, "withRole('admin', withSecurity(retentionHandler))")
src = add_import(src)
open(fp, 'w').write(src)
ok.append('legal/retention wrap')

# ── legal/incidents: auth inline getServerSession → validateOrigin inline (patrón supervisor-check) ──
fp = 'src/app/api/legal/incidents/route.ts'
src = open(fp).read()
if "validateOrigin" not in src:
    anchor = "async function postHandler(request: NextRequest) {"
    assert anchor in src, 'legal/incidents: ancla no encontrada'
    inject = anchor + """
    // F10 (ADNEGOCIO-SEC-F10-CSRF-RATELIMIT-001): control CSRF para escritura
    // con sesión por cookies (patrón supervisor-check — auth inline).
    if (!validateOrigin(request)) {
      return NextResponse.json({ error: 'INVALID_ORIGIN' }, { status: 403 });
    }
"""
    src = src.replace(anchor, inject)
    # import
    m = list(re.finditer(r"^import .*?from '@/lib/[^']+';\n", src, re.M))
    assert m
    src = src[:m[-1].end()] + "import { validateOrigin } from '@/lib/csrf';\n" + src[m[-1].end():]
    open(fp, 'w').write(src)
    ok.append('legal/incidents: CSRF inline')

print(f"=== OK: {len(ok)} ===")
for o in ok: print(' ', o)
print(f"=== FAIL: {len(fail)} ===")
for f in fail: print(' ', f)
sys.exit(1 if fail else 0)
