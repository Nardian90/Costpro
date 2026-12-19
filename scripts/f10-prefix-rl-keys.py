#!/usr/bin/env python3
"""
F10 Fase B3 — Prefijo de ruta en las claves de rate limit sin prefijo.

Defecto de disponibilidad detectado por el E2E de CI (2 specs 429): las 47
rutas con `rateLimit(clientId)` (clientId = session.user.id) compartían UN
SOLO bucket global de 30/min por usuario entre TODAS ellas — un usuario que
opera legítimamente catálogo + inventario + solicitudes agota la cuota de
rutas NO relacionadas (misión §9: no romper flujos legítimos).

Fix: cada archivo de ruta recibe su prefijo → `rateLimit(`<prefijo>:${clientId}`)`.
La identidad sigue siendo session.user.id (fuente confiable, F10 Fase A).
"""
import os, re, sys

PREFIXES = {
  'audit/events': 'audit-events',
  'catalog/master/[masterId]': 'catalog-master',
  'catalog/master/[masterId]/activate': 'catalog-master-activate',
  'catalog/master/[masterId]/propose': 'catalog-master-propose',
  'catalog/master/proposals/[proposalId]/review': 'catalog-master-review',
  'catalog/master': 'catalog-master-list',
  'catalog/products/[productId]/image': 'catalog-product-image',
  'catalog/products/[productId]': 'catalog-product',
  'catalog/products/[productId]/toggle-active': 'catalog-product-toggle-active',
  'catalog/products/[productId]/variants': 'catalog-product-variants',
  'catalog/products/bulk-category': 'catalog-products-bulk-category',
  'catalog/products/bulk-price': 'catalog-products-bulk-price',
  'catalog/products/bulk': 'catalog-products-bulk',
  'catalog/products': 'catalog-products',
  'catalog/store-link': 'catalog-store-link',
  'catalog/variants/[variantId]': 'catalog-variants',
  'inventory/adjust': 'inventory-adjust',
  'inventory/products': 'inventory-products',
  'inventory/receptions': 'inventory-receptions',
  'inventory': 'inventory-root',
  'inventory/stock/adjustments/confirm': 'stock-adjustments-confirm',
  'inventory/stock/adjustments/quick': 'stock-adjustments-quick',
  'inventory/stock/adjustments': 'stock-adjustments',
  'inventory/stock/adjustments/void': 'stock-adjustments-void',
  'inventory/stock/products/visibility/bulk': 'stock-visibility-bulk',
  'inventory/stock/products/visibility': 'stock-visibility',
  'inventory/stock/vales/confirm': 'vales-confirm',
  'inventory/stock/vales/void': 'vales-void',
  'material-requests/[requestId]/confirm': 'material-requests-confirm',
  'material-requests/[requestId]/reopen': 'material-requests-reopen',
  'material-requests/[requestId]': 'material-requests-update',
  'material-requests/[requestId]/submit': 'material-requests-submit',
  'material-requests/[requestId]/void': 'material-requests-void',
  'material-requests': 'material-requests',
  'roles/[id]': 'roles',
  'roles': 'roles',
  'rss': 'rss',
  'sync/batch': 'sync-batch',
  'sync/discard': 'sync-discard',
  'system-health/knowledge': 'system-health-knowledge',
  'system-health': 'system-health',
  'users/delete': 'users-delete',
  'users/managed-create': 'users-managed-create',
  'users/reset-password': 'users-reset-password',
  'users/toggle-status': 'users-toggle-status',
  'work-dates': 'work-dates',
}

ok, fail = [], []
for route, prefix in PREFIXES.items():
    fp = f'src/app/api/{route}/route.ts'
    if not os.path.exists(fp):
        fail.append(f'NO EXISTE: {fp}')
        continue
    src = open(fp).read()
    orig = src
    # rateLimit(clientId) y rateLimit(clientId, {...})
    src = re.sub(r"rateLimit\(clientId\)", f"rateLimit(`{prefix}:${{clientId}}`)", src)
    src = re.sub(r"rateLimit\(clientId, ", f"rateLimit(`{prefix}:${{clientId}}`, ", src)
    if src == orig:
        fail.append(f'SIN CAMBIOS: {route}')
        continue
    open(fp, 'w').write(src)
    ok.append(f'{route} → {prefix}')

print(f'OK: {len(ok)}')
print(f'FAIL: {len(fail)}')
for f in fail: print(' ', f)
sys.exit(1 if fail else 0)
