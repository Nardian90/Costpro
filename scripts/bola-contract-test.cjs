/**
 * Test de contrato automático (CI gate) — BOLA protection en API routes
 *
 * V2.12.38: Verifica que todo endpoint bajo /api/production-orders/[id]/...
 * y /api/accounts-receivable que recibe un ID de recurso multi-tenant
 * contenga el guard explícito:
 *
 *   if (order.store_id !== userData.active_store_id) return 403
 *   o
 *   if (store_id !== userData.active_store_id) return 403
 *
 * Esto cierra el hueco BOLA (Broken Object Level Authorization) que
 * se detectó manualmente por tercera vez. RLS actúa de red de seguridad
 * pero este test asegura defense-in-depth a nivel de aplicación.
 *
 * Ejecución:
 *   node scripts/bola-contract-test.cjs
 *
 * Exit codes:
 *   0 = todos los endpoints pasan
 *   1 = al menos un endpoint falla (build bloqueado)
 */
const fs = require('fs');
const path = require('path');

const API_BASE = path.join(__dirname, '..', 'src', 'app', 'api');

// Endpoints multi-tenant que DEBEN tener BOLA guard
const ENDPOINTS_TO_CHECK = [
  {
    path: 'production-orders/[id]/route.ts',
    description: 'GET/PATCH /api/production-orders/[id]',
    guardPatterns: [
      'order.store_id !== userData.active_store_id',
      'order.store_id !== userData?.active_store_id',
    ],
    minGuards: 2, // GET + PATCH deben tenerlo
  },
  {
    path: 'production-orders/[id]/payments/route.ts',
    description: 'POST /api/production-orders/[id]/payments',
    guardPatterns: [
      'order.store_id !== userData.active_store_id',
      'order.store_id !== userData?.active_store_id',
    ],
    minGuards: 1,
  },
  {
    path: 'production-orders/[id]/void/route.ts',
    description: 'POST /api/production-orders/[id]/void',
    guardPatterns: [
      'order.store_id',
      'membership',
    ],
    minGuards: 1,
  },
  {
    path: 'production-orders/[id]/pdf/route.ts',
    description: 'GET /api/production-orders/[id]/pdf',
    guardPatterns: [
      'membership',
      'order.store_id',
    ],
    minGuards: 1,
  },
  {
    path: 'accounts-receivable/route.ts',
    description: 'GET /api/accounts-receivable',
    guardPatterns: [
      'store_id !== userData.active_store_id',
      'store_id !== userData?.active_store_id',
    ],
    minGuards: 1,
  },
  // ARCH-SEC-F1 (H-01) — las 2 rutas BOLA cerradas en ADNEGOCIO-ARCH-SEC-F1+F2-001.
  // El guard es la autorización de membresía activa canViewStore(session.user, storeId)
  // (patrón certificado F3-P0-02) + validación de formato uuidRegex.
  // Continuación SEC-F1+F2-001 (§2.3): + filtro EXPLÍCITO received_services.store_id
  // en el join de service_cost_distributions (cliente administrativo sin RLS).
  {
    path: 'inventory/estructura-costo/route.ts',
    description: 'GET /api/inventory/estructura-costo',
    guardPatterns: [
      'canViewStore(session.user, storeId)',
      'uuidRegex.test(storeId)',
      'eq(\'received_services.store_id\', storeId)',
    ],
    minGuards: 3,
  },
  {
    path: 'received-services/analysis/route.ts',
    description: 'GET /api/received-services/analysis',
    guardPatterns: [
      'canViewStore(session.user, storeId)',
      'uuidRegex.test(storeId)',
      'uuidRegex.test(productId)',
    ],
    minGuards: 3,
  },
  // ARCH-SEC-F1 continuación (§2.3): las dos rutas de costeo restantes con join
  // a received_services bajo cliente administrativo — mismo filtro explícito +
  // autorización withStoreAccess (IC-F04-STORE-ACCESS).
  {
    path: 'inventory/costeo-dinamico/route.ts',
    description: 'GET /api/inventory/costeo-dinamico',
    guardPatterns: [
      'withStoreAccess',
      'eq(\'received_services.store_id\', storeId)',
    ],
    minGuards: 2,
  },
  {
    path: 'inventory/costeo-dinamico/simulate/route.ts',
    description: 'POST /api/inventory/costeo-dinamico/simulate',
    guardPatterns: [
      'withStoreAccess',
      'eq(\'received_services.store_id\', store_id)',
    ],
    minGuards: 2,
  },
  // ARCH-SEC-F1 continuación (§2.5, rutas alternativas de ESCRITURA del dominio):
  // la raíz resuelve la tienda REAL del servicio en servidor y exige
  // canManageStore antes de cualquier RPC/UPDATE; el GET exige canViewStore.
  {
    path: 'received-services/route.ts',
    description: 'GET/POST/PATCH/DELETE /api/received-services',
    guardPatterns: [
      'canViewStore(session.user, storeId)',
      'canManageStore(session.user, storeId)',
      'canManageStore(session.user, svcRow.store_id)',
    ],
    minGuards: 4,
  },
  {
    path: 'received-services/distribute/route.ts',
    description: 'POST /api/received-services/distribute',
    guardPatterns: [
      'canManageStore(session.user, svcRow.store_id)',
    ],
    minGuards: 1,
  },
  {
    path: 'received-services/links/route.ts',
    description: 'GET/POST /api/received-services/links',
    guardPatterns: [
      'canViewStore(session.user',
      'store_id) !== receiptStore',
    ],
    minGuards: 2,
  },
];

let passed = 0;
let failed = 0;
const failures = [];

console.log('═'.repeat(70));
console.log('🔒 BOLA Contract Test — Verificación de store_id guards');
console.log('═'.repeat(70));

for (const endpoint of ENDPOINTS_TO_CHECK) {
  const filePath = path.join(API_BASE, endpoint.path);
  if (!fs.existsSync(filePath)) {
    console.log(`  ⚠️  SKIP: ${endpoint.path} (archivo no existe)`);
    continue;
  }

  const content = fs.readFileSync(filePath, 'utf8');

  // Contar cuántos guards hay
  let guardCount = 0;
  for (const pattern of endpoint.guardPatterns) {
    const regex = new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g');
    const matches = content.match(regex);
    if (matches) guardCount += matches.length;
  }

  if (guardCount >= endpoint.minGuards) {
    console.log(`  ✅ ${endpoint.description}: ${guardCount} guard(s) encontrado(s)`);
    passed++;
  } else {
    console.log(`  ❌ ${endpoint.description}: solo ${guardCount} guard(s), esperaba ≥${endpoint.minGuards}`);
    failures.push({
      endpoint: endpoint.description,
      file: endpoint.path,
      found: guardCount,
      expected: endpoint.minGuards,
    });
    failed++;
  }
}

console.log('═'.repeat(70));
console.log(`Resultados: ${passed} pasaron, ${failed} fallaron`);

if (failed > 0) {
  console.log('\nEndpoints que fallaron:');
  failures.forEach(f => {
    console.log(`  ❌ ${f.endpoint} (${f.file})`);
    console.log(`     Encontrados: ${f.found}, Esperados: ≥${f.expected}`);
    console.log(`     Fix: añadir 'if (order.store_id !== userData.active_store_id) return 403'`);
  });
  console.log('\n🚫 BUILD BLOQUEADO — fix los guards antes de deployar');
  process.exit(1);
} else {
  console.log('\n✅ Todos los endpoints tienen BOLA guard explícito');
  process.exit(0);
}
