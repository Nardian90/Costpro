/**
 * ADNEGOCIO-ENGINEERING-CONTROL-CENTER-001 — Definición curada del mapa.
 *
 * Los componentes y aristas se derivan de las fuentes canónicas:
 *  - DOMAIN-MATRIX.md (14 dominios, estado arquitectónico, puerta, tests, riesgos)
 *  - DATA-ACCESS-MAP.md (4 planos: navegador, rutas API, src/server, PostgreSQL)
 *  - ROADMAP.md §2/§3 (misiones F6a–F7: qué vistas usan qué puertas)
 *  - docs/governance/* (estado de verificación y riesgos abiertos)
 *
 * Cada componente/arista cita su fuente. `baseHealth` es el estado de
 * verificación DOCUMENTADO; los OIs vinculados solo pueden DEGRADARLO
 * (regla determinista en computeComponentHealth). Ningún componente o arista
 * se inventa: lo no verificable queda como «not_assessed» o se omite.
 */

import type { ComponentHealth, MapComponent, MapEdge, OpenItem, SourceRef } from './schema';
import type { RegistryView } from './parsers';

export const DOMAIN_MATRIX_DOC = 'docs/audits/ADNEGOCIO-ARCH-GLOBAL-001/DOMAIN-MATRIX.md';
export const DATA_ACCESS_MAP_DOC = 'docs/audits/ADNEGOCIO-ARCH-GLOBAL-001/DATA-ACCESS-MAP.md';
export const ROADMAP_DOC = 'docs/audits/ADNEGOCIO-ARCH-GLOBAL-001/ROADMAP.md';
export const OPEN_ITEMS_DOC = 'docs/governance/OPEN-ITEMS.md';

export interface ComponentSeed {
  id: string;
  layer: MapComponent['layer'];
  domain: string;
  title: string;
  description: string;
  /** Estado documentado (solo puede degradarse por OIs abiertos). */
  baseHealth: ComponentHealth;
  views?: string[];
  apiRoutes?: string[];
  services?: string[];
  dataDependencies?: string[];
  openItems?: string[];
  risks?: string[];
  tests?: string;
  evidence?: string[];
  domainState?: string;
  source: SourceRef;
}

/**
 * Semillas de componentes. Los IDs de vista/índice se VALIDAN en build-model
 * contra los inventarios reales (registry + OPEN-ITEMS): una referencia a una
 * vista o un OI inexistente rompe la generación (fail-closed).
 */
export const COMPONENT_SEEDS: ComponentSeed[] = [
  // ── CAPA 1: EXPERIENCIA / UI ────────────────────────────────────────────────
  {
    id: 'exp-pos',
    layer: 'experiencia',
    domain: 'POS y ventas',
    title: 'POS, ventas y catálogo de venta',
    description:
      'Punto de venta, historial de ventas, catálogo de ventas tipo Excel y listado de precios con PDF. Fuente de verdad: RPC create_sale_v2 (+void/reverse).',
    baseHealth: 'verified',
    views: ['pos', 'sales', 'sales_catalog', 'listado-precios', 'vales_salida'],
    services: ['pos-undo'],
    dataDependencies: ['RPC create_sale_v2', 'RPC void/reverse', 'pos_undo'],
    tests: '8 e2e / 59 unit (DOMAIN-MATRIX 2026-12-09)',
    evidence: ['DOMAIN-MATRIX dominio 1 (MADURO): 0 escrituras UI fuera de puerta'],
    domainState: 'MADURO',
    source: { doc: DOMAIN_MATRIX_DOC, section: 'Matriz, dominio 1' },
  },
  {
    id: 'exp-inventario',
    layer: 'experiencia',
    domain: 'Inventario',
    title: 'Inventario, ajustes y conteos',
    description:
      'Existencias, historial de movimientos, ajustes, inventario físico, conteos y etiquetas. Puerta /api/inventory/** + src/server/inventario.',
    baseHealth: 'partially_verified',
    views: ['inventory', 'history', 'inventory_adjustments', 'physical_inventory', 'inventory_count', 'labels'],
    services: ['inventario'],
    apiRoutes: ['/api/inventory/**'],
    dataDependencies: ['RPC register_stock_movement', 'tabla products'],
    openItems: [],
    tests: '5 e2e / 24 unit (DOMAIN-MATRIX 2026-12-09)',
    evidence: ['DOMAIN-MATRIX dominio 2: 10 escrituras products desde vistas vecinas'],
    domainState: 'MADURO',
    source: { doc: DOMAIN_MATRIX_DOC, section: 'Matriz, dominio 2' },
  },
  {
    id: 'exp-recepciones',
    layer: 'experiencia',
    domain: 'Recepciones',
    title: 'Recepción de mercancía y solicitudes',
    description:
      'Recepción de mercancía y flujo documental de solicitudes de materiales (SC-2-07). 14 subrutas bajo /api/inventory/receptions.',
    baseHealth: 'partially_verified',
    views: ['recepcion', 'solicitud_materiales'],
    services: ['recepciones', 'solicitudes-materiales'],
    apiRoutes: ['/api/inventory/receptions/**'],
    dataDependencies: ['RPC register_reception (familia)'],
    tests: '5 e2e / 23 unit (DOMAIN-MATRIX 2026-12-09)',
    evidence: ['DOMAIN-MATRIX dominio 3 (MADURO, primer piloto)'],
    domainState: 'MADURO',
    source: { doc: DOMAIN_MATRIX_DOC, section: 'Matriz, dominio 3' },
  },
  {
    id: 'exp-transferencias',
    layer: 'experiencia',
    domain: 'Transferencias y devoluciones',
    title: 'Transferencias y devoluciones',
    description:
      'Traslados entre almacenes/tiendas y devoluciones. RPC create/confirm/cancel_transfer y create_devolution_v2.',
    baseHealth: 'partially_verified',
    views: ['transferencias'],
    apiRoutes: ['/api/transfers', '/api/devolutions', '/api/reverse'],
    dataDependencies: ['RPC create_transfer', 'RPC confirm_transfer', 'RPC cancel_transfer', 'RPC create_devolution_v2'],
    tests: '2 e2e / 15 unit (DOMAIN-MATRIX 2026-12-09)',
    evidence: ['DOMAIN-MATRIX dominio 6 (PARCIAL)'],
    domainState: 'PARCIAL',
    source: { doc: DOMAIN_MATRIX_DOC, section: 'Matriz, dominio 6' },
  },
  {
    id: 'exp-finanzas',
    layer: 'experiencia',
    domain: 'Finanzas y CxC/CxP',
    title: 'Central financiera y caja',
    description:
      'Hub Finanzas: servicios recibidos, cuentas por cobrar/pagar, caja (turnos/arqueo), ingresos/egresos y clasificador de terceros. F7 introduce el servicio de dominio finanzas.',
    baseHealth: 'partially_verified',
    views: ['finanzas', 'caja', 'ingresos_egresos', 'clientes-proveedores'],
    services: ['finanzas', 'parties'],
    apiRoutes: ['/api/fin/**', '/api/payments', '/api/accounts-*'],
    dataDependencies: ['motor PostgreSQL fin_*', 'RPC register_supplier_payment*', 'tabla cash_closures'],
    openItems: ['OI-006', 'OI-016', 'OI-018'],
    tests: 'Finanzas 11 e2e / 90 unit; CxC 2/18 (DOMAIN-MATRIX 2026-12-09)',
    evidence: ['F7 (PR #1897, merge 1a66c87e): paridad financiera 12 fixtures dorados', 'DOMAIN-MATRIX dominio 4 (FRAGMENTADO → F7)'],
    domainState: 'F7 COMPLETADA EN CÓDIGO',
    source: { doc: ROADMAP_DOC, section: '§2 ARCH-GW-F7' },
  },
  {
    id: 'exp-catalogo',
    layer: 'experiencia',
    domain: 'Catálogo maestro',
    title: 'Catálogo maestro de productos',
    description:
      'Catálogo maestro de productos y servicios multi-tienda. Puerta /api/catalog/** + src/server/productos (PILOT-002).',
    baseHealth: 'partially_verified',
    views: ['catalog'],
    services: ['productos'],
    apiRoutes: ['/api/catalog/**'],
    dataDependencies: ['master_products/products', 'RPCs master_*'],
    tests: '9 e2e / 54 unit (DOMAIN-MATRIX 2026-12-09)',
    evidence: ['DOMAIN-MATRIX dominio 8 (EN TRANSICIÓN)', 'F6b (PR #1879): últimas 3 escrituras migradas a PILOT-002'],
    domainState: 'EN TRANSICIÓN',
    source: { doc: DOMAIN_MATRIX_DOC, section: 'Matriz, dominio 8' },
  },
  {
    id: 'exp-costos',
    layer: 'experiencia',
    domain: 'Costos / cost sheets',
    title: 'Costeo y fichas de costo',
    description:
      'Estructura de costo, costeo dinámico por absorción y fichas de costo (Res. 148/2023). Motor TS cost-engine + RPC save_product_cost_sheet.',
    baseHealth: 'partially_verified',
    views: ['estructura-costo', 'costeo-dinamico', 'cost-sheets'],
    services: ['cost-sheet-templates'],
    apiRoutes: ['/api/cost-sheets/**'],
    dataDependencies: ['RPC save_product_cost_sheet', 'motor TS cost-engine'],
    tests: '4 e2e / 19 unit (DOMAIN-MATRIX 2026-12-09)',
    evidence: ['DOMAIN-MATRIX dominio 9 (EN TRANSICIÓN)', '5 pilotos responsive CERRADOS (ROADMAP §3.7)'],
    domainState: 'EN TRANSICIÓN',
    source: { doc: DOMAIN_MATRIX_DOC, section: 'Matriz, dominio 9' },
  },
  {
    id: 'exp-analitica',
    layer: 'experiencia',
    domain: 'Reportes y analítica',
    title: 'Reportes, IPV y analítica',
    description:
      'Generación de reportes, Índice de Precios de Venta, análisis servicios vs. ventas y dashboard de tienda. report_runs + Storage + RPCs KPI.',
    baseHealth: 'partially_verified',
    views: ['reports', 'ipv', 'services-vs-sales', 'store-dashboard'],
    apiRoutes: ['/api/reports/**'],
    dataDependencies: ['report_runs', 'Storage', 'RPCs KPI'],
    tests: '2 e2e / 61 unit (DOMAIN-MATRIX 2026-12-09)',
    evidence: ['DOMAIN-MATRIX dominio 10 (FRAGMENTADO): IPV Dexie duplica lógica server'],
    domainState: 'FRAGMENTADO',
    source: { doc: DOMAIN_MATRIX_DOC, section: 'Matriz, dominio 10' },
  },
  {
    id: 'exp-usuarios',
    layer: 'experiencia',
    domain: 'Usuarios y permisos',
    title: 'Usuarios, roles y organizaciones',
    description:
      'Gestión de usuarios, roles, organizaciones y tiendas. RPCs managed_* + /api/users/** + src/server/roles.',
    baseHealth: 'partially_verified',
    views: ['users', 'roles', 'organizations', 'stores'],
    services: ['roles'],
    apiRoutes: ['/api/users/**', '/api/roles', '/api/stores/**'],
    dataDependencies: ['RPC managed_*', 'user_preferences'],
    openItems: ['OI-010'],
    tests: '8 e2e / 50 unit (DOMAIN-MATRIX 2026-12-09)',
    evidence: ['DOMAIN-MATRIX dominio 12 (MADURO con grietas)'],
    domainState: 'MADURO CON GRIETAS',
    source: { doc: DOMAIN_MATRIX_DOC, section: 'Matriz, dominio 12' },
  },
  {
    id: 'exp-config',
    layer: 'experiencia',
    domain: 'Config y administración',
    title: 'Ajustes, auditoría y mensajería',
    description:
      'Ajustes (plan/impuestos/claves IA), logs de auditoría, gestión RSS y mensajería WhatsApp/Telegram. F6a abrió la puerta /api/store-config/*.',
    baseHealth: 'attention',
    views: ['settings', 'audit', 'rss_management'],
    services: ['store-config', 'audit'],
    apiRoutes: ['/api/store-config/*'],
    dataDependencies: ['perfiles/plan', 'tax_configurations', 'ai_api_keys', 'whatsapp_configs'],
    openItems: ['OI-004', 'OI-005', 'OI-024'],
    risks: ['R-20'],
    tests: 'Config 18 e2e / 90 unit (DOMAIN-MATRIX 2026-12-09)',
    evidence: ['F6a (PR #1876): SettingsView 100% migrada a la puerta', 'Mensajería: 12 vistas sin acceso Supabase (F6c)'],
    domainState: 'EN TRANSICIÓN',
    source: { doc: ROADMAP_DOC, section: '§2 ARCH-GW-F6' },
  },
  {
    id: 'exp-ia',
    layer: 'experiencia',
    domain: 'IA y asistencia',
    title: 'Asistente IA y centro de mando',
    description:
      'Chat con Darian (z.ai/GLM, Gemini, OpenAI-compatible) y AI Command Center con acciones recientes.',
    baseHealth: 'partially_verified',
    views: ['chat', 'dashboard'],
    apiRoutes: ['/api/ai/**'],
    openItems: ['OI-004'],
    evidence: ['viewRegistry: chat/dashboard (asistente IA integrado)', 'OI-004: alta de claves IA rota (§4.3.9) — requiere decisión ACL'],
    source: { doc: OPEN_ITEMS_DOC, section: 'OI-004' },
  },
  {
    id: 'exp-contenido',
    layer: 'experiencia',
    domain: 'Contenido y ayuda',
    title: 'Ayuda, wiki, legal y noticias',
    description:
      'Centro de Ayuda (Diátaxis, 73 docs), wiki contable, normativas legales y tablón de noticias RSS.',
    baseHealth: 'partially_verified',
    views: ['help', 'wiki', 'legal', 'news'],
    apiRoutes: ['/api/help/**'],
    evidence: ['PRODUCT-READINESS F: ayuda in-app Diátaxis (73 docs)'],
    source: { doc: 'docs/governance/PRODUCT-READINESS.md', section: '§2 F' },
  },
  {
    id: 'exp-salud',
    layer: 'experiencia',
    domain: 'Salud y monitoreo',
    title: 'Salud del sistema y monitoreo',
    description:
      'Esta vista (Salud → centro de control de ingeniería) y Monitoreo de consumo Vercel/Supabase con alertas de límites.',
    baseHealth: 'partially_verified',
    views: ['health'],
    apiRoutes: ['/api/intelligence', '/api/system-health/**', '/api/system/engineering-control'],
    evidence: ['Vista Salud: comprobaciones reales API/BD/sesión bajo demanda', 'usage-monitoring (nav SISTEMA): consumo estimado Vercel + Supabase'],
    source: { doc: 'src/app/api/intelligence/route.ts', section: 'contrato /api/intelligence' },
  },
  {
    id: 'exp-herramientas',
    layer: 'experiencia',
    domain: 'Herramientas de operación',
    title: 'Calculadora Pro',
    description: 'Calculadora con historial persistente, memoria y desglose de billetes (apoyo a operaciones de caja).',
    baseHealth: 'not_assessed',
    views: ['calculator'],
    evidence: ['viewRegistry: calculator — sin evaluación de dominio en DOMAIN-MATRIX (clasificación inferred)'],
    source: { doc: 'src/config/viewRegistry.ts', section: 'calculator' },
  },

  // ── CAPA 2: API / CONTRATOS ────────────────────────────────────────────────
  {
    id: 'api-authz',
    layer: 'api',
    domain: 'Autenticación y autorización',
    title: 'Middleware de autorización de rutas',
    description:
      'Cobertura de auth por ruta: withAuth 163 · withStoreAccess 57 · withSecurity 54 · withRole 33 · cron 5 · webhooks firmados 2 · públicos 3 (medición 2026-12-09).',
    baseHealth: 'verified',
    apiRoutes: ['src/app/api/** (todas las familias)'],
    openItems: ['OI-028'],
    evidence: ['DATA-ACCESS-MAP §1 plano 2 (medición 2026-12-09)', 'Gate SEC-003 audit-route-auth: PASS cobertura completa (QUALITY-BASELINE §4)'],
    source: { doc: DATA_ACCESS_MAP_DOC, section: '§1 plano 2' },
  },
  {
    id: 'api-csrf-rl',
    layer: 'api',
    domain: 'CSRF y rate limiting',
    title: 'CSRF y rate limiting (F10)',
    description:
      'Cobertura 220/223 escrituras (3 exclusiones justificadas) + 66 claves RL evadibles corregidas + checks 6/7 fail-closed del gate TS.',
    baseHealth: 'verified',
    openItems: [],
    evidence: ['F10 (PR #1891, merge fbe6075fa): vitest 8.234 OK + 18 tests nuevos + E2E aislada 4/4', 'QUALITY-BASELINE §4: gate TS checks PASS'],
    source: { doc: ROADMAP_DOC, section: '§2 ARCH-CTR-F10' },
  },
  {
    id: 'api-gateways',
    layer: 'api',
    domain: 'Puertas de dominio (OLA 3)',
    title: 'Puertas de dominio F6a–F6e + F7',
    description:
      'Puertas por dominio: config (F6a /api/store-config/*), catálogo (F6b PILOT-002), mensajería (F6c), caja (F6d /api/cash-closures/*), finanzas (F7). Línea base UI-Supabase 438→277.',
    baseHealth: 'verified',
    apiRoutes: ['/api/store-config/*', '/api/catalog/**', '/api/whatsapp/**', '/api/telegram/**', '/api/cash-closures/*', '/api/fin/**'],
    openItems: ['OI-010'],
    evidence: ['ROADMAP §2 F6: F6a-F6e COMPLETADAS EN CÓDIGO (2026-12-18/19)', 'F7: PR #1897 merge 1a66c87e (2026-12-22)'],
    source: { doc: ROADMAP_DOC, section: '§2 Gateways' },
  },
  {
    id: 'api-service-role',
    layer: 'api',
    domain: 'Rutas service-role',
    title: 'Rutas service-role artesanales (F8)',
    description:
      '67 rutas certificadas con escrituras directas en handler (~51 service-role) según B-2 §6/H-06 (2026-12-09); 50 archivos mencionan service_role hoy. Normalización F8 PENDIENTE.',
    baseHealth: 'attention',
    openItems: ['OI-008'],
    evidence: ['QUALITY-BASELINE §5: 50 archivos API mencionan service_role (cifra orientativa)', 'ROADMAP §2 ARCH-GW-F8: PENDIENTE, por dominio'],
    source: { doc: ROADMAP_DOC, section: '§2 ARCH-GW-F8' },
  },
  {
    id: 'api-contracts',
    layer: 'api',
    domain: 'Validación y contratos',
    title: 'Validación de entrada y errores uniformes (F9)',
    description:
      'Helper central parse+error-map pendiente; contratos tipados (Zod) existen en puertas nuevas (F6a+, F7).',
    baseHealth: 'attention',
    openItems: ['OI-009'],
    evidence: ['ROADMAP §2 ARCH-CTR-F9: PENDIENTE', 'OI-009: contratos API inconsistentes'],
    source: { doc: OPEN_ITEMS_DOC, section: 'OI-009' },
  },
  {
    id: 'api-whatsapp-anon',
    layer: 'api',
    domain: 'Mensajería de solo lectura',
    title: 'Rutas whatsapp con cliente anon (H-08)',
    description:
      'Rutas de solo lectura de mensajería atendidas con cliente anon; documentado, inclusión en puerta pendiente.',
    baseHealth: 'attention',
    openItems: ['OI-024'],
    evidence: ['OI-024 / H-08 (DOMAIN-MATRIX dominio 14)'],
    source: { doc: OPEN_ITEMS_DOC, section: 'OI-024' },
  },

  // ── CAPA 3: SERVICIOS DE DOMINIO ────────────────────────────────────────────
  {
    id: 'svc-store-config',
    layer: 'servicios',
    domain: 'Config y usuarios',
    title: 'Puerta store-config (F6a)',
    description:
      'Puerta /api/store-config/* (plan/impuestos/claves IA) + orchestrator por RPC certificado. Hallazgos F6a: 3 writes históricos de los que 2 estaban ROTOS en producción.',
    baseHealth: 'partially_verified',
    services: ['store-config'],
    apiRoutes: ['/api/store-config/*'],
    openItems: ['OI-004', 'OI-005'],
    evidence: ['F6a (PR #1876): gate UI-Supabase 293→283', 'OI-004/OI-005: decisiones ACL del propietario pendientes'],
    source: { doc: ROADMAP_DOC, section: '§2 F6 / M5' },
  },
  {
    id: 'svc-finanzas',
    layer: 'servicios',
    domain: 'Finanzas',
    title: 'Servicio de dominio finanzas (F7)',
    description:
      'Servicio TS para finanzas (caja/ajustes) con paridad financiera byte a byte (12 fixtures dorados pre/post refactor).',
    baseHealth: 'partially_verified',
    services: ['finanzas'],
    apiRoutes: ['/api/fin/**'],
    dataDependencies: ['motor PostgreSQL fin_*'],
    openItems: ['OI-003'],
    evidence: ['F7 (PR #1897, merge 1a66c87e): batería P2 13/13 PASS (2026-12-22)', 'OI-003: drift de sonda R-33 tras F7'],
    source: { doc: ROADMAP_DOC, section: '§2 ARCH-GW-F7' },
  },
  {
    id: 'svc-inventario',
    layer: 'servicios',
    domain: 'Inventario',
    title: 'Servicio inventario',
    description: 'Patrón contracts/http/service para inventario (src/server/inventario).',
    baseHealth: 'partially_verified',
    services: ['inventario'],
    apiRoutes: ['/api/inventory/**'],
    dataDependencies: ['RPC register_stock_movement'],
    evidence: ['DATA-ACCESS-MAP §1 plano 3: patrón contracts/http/service'],
    source: { doc: DATA_ACCESS_MAP_DOC, section: '§1 plano 3' },
  },
  {
    id: 'svc-recepciones',
    layer: 'servicios',
    domain: 'Recepciones',
    title: 'Servicio recepciones',
    description: 'Primer servicio de dominio del patrón (src/server/recepciones).',
    baseHealth: 'verified',
    services: ['recepciones'],
    apiRoutes: ['/api/inventory/receptions/**'],
    evidence: ['DATA-ACCESS-MAP §1 plano 3: primer piloto del patrón'],
    source: { doc: DATA_ACCESS_MAP_DOC, section: '§1 plano 3' },
  },
  {
    id: 'svc-productos',
    layer: 'servicios',
    domain: 'Catálogo maestro',
    title: 'Servicio productos (catálogo)',
    description:
      'Puerta de visibilidad PILOT-002 para catálogo; auditoría server-side también desde POS/Catálogo-vitrina (F6b).',
    baseHealth: 'partially_verified',
    services: ['productos'],
    apiRoutes: ['/api/catalog/**'],
    evidence: ['F6b (PR #1879, merge bb209a272a): allowlist 352→348'],
    source: { doc: ROADMAP_DOC, section: '§2 F6 / M6' },
  },
  {
    id: 'svc-mensajeria',
    layer: 'servicios',
    domain: 'Mensajería',
    title: 'Puertas de mensajería (F6c)',
    description:
      'Puertas del dominio mensajería (read_receipt WA/TG + config); 12 vistas de mensajería quedan sin acceso Supabase.',
    baseHealth: 'verified',
    apiRoutes: ['/api/whatsapp/**', '/api/telegram/**'],
    openItems: ['OI-024'],
    evidence: ['F6c (PR #1882, merge a81a66ba1): allowlist 348→334; session_data (creds Baileys) ya no viaja al cliente'],
    source: { doc: ROADMAP_DOC, section: '§2 F6 / M7' },
  },
  {
    id: 'svc-caja',
    layer: 'servicios',
    domain: 'Caja',
    title: 'Puerta de caja (F6d)',
    description:
      'Fallback de apertura y declaración del cajero migrados a /api/cash-closures/*; cash-service queda de solo lectura.',
    baseHealth: 'partially_verified',
    apiRoutes: ['/api/cash-closures/*'],
    dataDependencies: ['tabla cash_closures'],
    openItems: ['OI-006'],
    evidence: ['F6d (PR #1884, merge 5b58c10995): allowlist 334→332', 'Hallazgo preexistente: trigger prevent_cash_closure_edit no-op DELETE (OI-006)'],
    source: { doc: ROADMAP_DOC, section: '§2 F6 / M8' },
  },
  {
    id: 'svc-otros',
    layer: 'servicios',
    domain: 'Otros servicios de dominio',
    title: 'parties · roles · audit · cost-sheet-templates · pos-undo · solicitudes-materiales',
    description:
      'Servicios de dominio restantes del patrón src/server: parties (terceros), roles, audit, cost-sheet-templates, pos-undo, solicitudes-materiales.',
    baseHealth: 'partially_verified',
    services: ['parties', 'roles', 'audit', 'cost-sheet-templates', 'pos-undo', 'solicitudes-materiales'],
    evidence: ['DATA-ACCESS-MAP §1 plano 3 (9 servicios, 2026-12-09) + finanzas/store-config (F7/F6a)'],
    source: { doc: DATA_ACCESS_MAP_DOC, section: '§1 plano 3' },
  },

  // ── CAPA 4: DATOS / SEGURIDAD ──────────────────────────────────────────────
  {
    id: 'data-postgres',
    layer: 'datos',
    domain: 'PostgreSQL / Supabase',
    title: 'PostgreSQL de producción (Supabase)',
    description:
      '677 funciones (413 security definer, search_path 413/413) · 187 tablas con RLS 100% · 452 políticas · 175 triggers (medición 2026-12-09).',
    baseHealth: 'verified',
    dataDependencies: ['RLS', 'policies', 'triggers'],
    evidence: ['DATA-ACCESS-MAP §1 plano 4 (medición 2026-12-09)', 'Contrato estático 238/238 migraciones representadas (QUALITY-BASELINE §4)'],
    source: { doc: DATA_ACCESS_MAP_DOC, section: '§1 plano 4' },
  },
  {
    id: 'data-rls',
    layer: 'datos',
    domain: 'RLS y multi-tenant',
    title: 'RLS, policies y fronteras multi-tienda',
    description:
      'RLS certificado por fingerprint (238/238); BOLA cross-store cerrado (F1, 12/12 endpoints); store_id verificado en ruta (145+).',
    baseHealth: 'verified',
    openItems: ['OI-021'],
    evidence: ['F1 BOLA: PR #1816, E2E denegación 403', 'QUALITY-BASELINE §4: BOLA guards 12/12 PASS'],
    source: { doc: ROADMAP_DOC, section: '§2 Seguridad P1' },
  },
  {
    id: 'data-migrations',
    layer: 'datos',
    domain: 'Migraciones',
    title: 'Stream de migraciones',
    description:
      '683 migraciones SQL en el stream; última 20261219120000 (RLS 4 tablas). Aplicación por canal gobernado §11g con PRE/POST fail-closed.',
    baseHealth: 'partially_verified',
    openItems: ['OI-002', 'OI-011', 'OI-018', 'OI-020', 'OI-029'],
    evidence: ['QUALITY-BASELINE §1: 683 migraciones (d982c8ce0)', 'OI-002: 3 migraciones stream-ahead pendientes §11g (R-23/R-24/R-34)'],
    source: { doc: 'docs/governance/QUALITY-BASELINE.md', section: '§1' },
  },
  {
    id: 'data-ledger',
    layer: 'datos',
    domain: 'Ledger §11g',
    title: 'Ledger de migraciones y fidelidad',
    description:
      'Ledger append-only con hashes por fila; fidelidad producción↔stream 7/7 (2026-12-16) con 3 paquetes SIN_APLICAR hoy. Rectificación fila 104 bloqueada por CHECK.',
    baseHealth: 'partially_verified',
    openItems: ['OI-002', 'OI-018'],
    evidence: ['ROADMAP §2: ledger-sync-check MATCH_RECONCILED ×2; fila 104 BLOQUEADA por limitación técnica', 'PRODUCT-STATUS §2: fidelidad FULL 7/7 con 3 pendientes'],
    source: { doc: ROADMAP_DOC, section: '§2 Ledger' },
  },
  {
    id: 'data-audit',
    layer: 'datos',
    domain: 'Auditoría',
    title: 'audit_events / audit_logs',
    description:
      'Eventos de auditoría server-side (F3, fila 101); audit_logs insert con admin client desde bot-service en revisión (R-20).',
    baseHealth: 'partially_verified',
    risks: ['R-20'],
    openItems: ['OI-021'],
    evidence: ['F3 (PR #1813): limpieza audit_events, fila 101', 'R-20: whitelist de audit_logs null-safe (PR #1901 ABIERTO — no fusionado)'],
    source: { doc: 'docs/quality/business-rules/RISK-REGISTER.md', section: 'R-20' },
  },
  {
    id: 'data-fin-engine',
    layer: 'datos',
    domain: 'Motor contable',
    title: 'Motor contable fin_*',
    description:
      'Motor PostgreSQL de partida doble (fin_*): reglas por tipo documental, saldos e invariantes. Fuente de verdad del dominio finanzas.',
    baseHealth: 'verified',
    dataDependencies: ['funciones fin_*'],
    evidence: ['DOMAIN-MATRIX dominio 4: motor PostgreSQL fin_* (correcto)', 'F5 §11g: 8 operaciones productivas, backfill CxC 1.072/1.072'],
    source: { doc: DOMAIN_MATRIX_DOC, section: 'Matriz, dominio 4' },
  },

  // ── CAPA 5: PLATAFORMA / OPERACIONES ───────────────────────────────────────
  {
    id: 'plat-vercel',
    layer: 'plataforma',
    domain: 'Vercel',
    title: 'Vercel (producción)',
    description:
      'Producción READY sobre d982c8ce (dpl_2Y53mw, 2026-12-22); build con type-check activo. Previews READY en 8c98f572/49799566.',
    baseHealth: 'verified',
    evidence: ['PRODUCT-STATUS §2: VERIFIED-GITHUB', 'QUALITY-BASELINE §7'],
    source: { doc: 'docs/governance/QUALITY-BASELINE.md', section: '§7' },
  },
  {
    id: 'plat-supabase',
    layer: 'plataforma',
    domain: 'Supabase',
    title: 'Supabase Auth / DB / Storage',
    description:
      'Proyecto de producción wthkddeleylijmonclxg (Auth, Postgres, Storage). Instancia aislada CostproE2E para E2E.',
    baseHealth: 'verified',
    evidence: ['PRODUCT-STATUS §1: stack Supabase', 'E2E aislado: check-e2e-config + aislamiento probado (fail-closed)'],
    source: { doc: 'docs/governance/PRODUCT-STATUS.md', section: '§1' },
  },
  {
    id: 'plat-actions',
    layer: 'plataforma',
    domain: 'GitHub Actions',
    title: 'GitHub Actions (CI)',
    description:
      'ROTO al arranque desde 2026-12-20 ~23:59Z (R-38): 0 pasos, runner_id=0, ~8 s. Últimos verdes: 2026-12-20 22:56–22:57Z. Ningún CI puede verificarse en remoto.',
    baseHealth: 'unresolved',
    openItems: ['OI-001'],
    risks: ['R-38'],
    evidence: ['R-38 (OPS-003, P3 HUMAN): fallos de arranque sistemáticos', 'OI-001: WAITING_OWNER — propietario revisa billing/cuota'],
    source: { doc: OPEN_ITEMS_DOC, section: 'OI-001' },
  },
  {
    id: 'plat-pm2-socket',
    layer: 'plataforma',
    domain: 'Servidor local',
    title: 'Socket.io + PM2 (local)',
    description:
      'Servidor custom (server.ts) con Socket.io orquestado por PM2 en local; healthcheck GET /api/health; Vercel en producción.',
    baseHealth: 'verified',
    evidence: ['PRODUCT-STATUS §4: server PM2 con healthcheck', 'QUALITY-BASELINE §7: sandbox local (vitest/ESLint OK, tsc OOM documentado)'],
    source: { doc: 'docs/governance/PRODUCT-STATUS.md', section: '§4' },
  },
  {
    id: 'plat-backups',
    layer: 'plataforma',
    domain: 'Backups',
    title: 'Backups con restauración REAL',
    description:
      'Volcados lógicos con restauración probada en instancia aislada (13/13, 17/17, 18/18 conteos idénticos + drill DOWN). Copia cifrada al propietario (2026-12-15/16).',
    baseHealth: 'verified',
    evidence: ['PRODUCT-STATUS §2: VERIFIED (bajo demanda)'],
    source: { doc: 'docs/governance/PRODUCT-STATUS.md', section: '§2' },
  },
  {
    id: 'plat-monitoring',
    layer: 'plataforma',
    domain: 'Monitoreo',
    title: 'Sentry / OpenTelemetry / monitoreo de uso',
    description:
      'Sentry + OpenTelemetry instrumentados; monitoreo/alertas 24×7 no evidenciados; vista Monitoreo de consumo (nav SISTEMA) con alertas 60/80/90%.',
    baseHealth: 'partially_verified',
    evidence: ['PRODUCT-READINESS §2 G: monitoreo/alertas 24×7 no evidenciados', 'usage-monitoring (nav SISTEMA): forecast mensual'],
    source: { doc: 'docs/governance/PRODUCT-READINESS.md', section: '§2 G' },
  },
];

/** Aristas (relaciones componente→componente) con su fuente documental. */
export const EDGE_SEEDS: MapEdge[] = [
  // Experiencia → puertas/servicios (migraciones F6 documentadas en ROADMAP §2)
  { from: 'exp-config', to: 'api-gateways', kind: 'documented', source: { doc: ROADMAP_DOC, section: '§2 F6a: SettingsView 100% migrada' } },
  { from: 'exp-usuarios', to: 'svc-otros', kind: 'documented', source: { doc: DATA_ACCESS_MAP_DOC, section: '§1 plano 3: roles' } },
  { from: 'exp-usuarios', to: 'data-postgres', kind: 'documented', source: { doc: DATA_ACCESS_MAP_DOC, section: '§2: user-service.ts:92/125 (OI-010, residual)' } },
  { from: 'exp-inventario', to: 'svc-inventario', kind: 'documented', source: { doc: DOMAIN_MATRIX_DOC, section: 'dominio 2: /api/inventory/** + src/server/inventario' } },
  { from: 'exp-recepciones', to: 'svc-recepciones', kind: 'documented', source: { doc: DOMAIN_MATRIX_DOC, section: 'dominio 3: 14 subrutas' } },
  { from: 'exp-catalogo', to: 'svc-productos', kind: 'documented', source: { doc: ROADMAP_DOC, section: '§2 F6b: misma puerta PILOT-002' } },
  { from: 'exp-finanzas', to: 'svc-finanzas', kind: 'documented', source: { doc: ROADMAP_DOC, section: '§2 F7: servicio de dominio finanzas' } },
  { from: 'exp-finanzas', to: 'data-fin-engine', kind: 'documented', source: { doc: DOMAIN_MATRIX_DOC, section: 'dominio 4: motor PostgreSQL fin_*' } },
  { from: 'exp-finanzas', to: 'svc-caja', kind: 'documented', source: { doc: ROADMAP_DOC, section: '§2 F6d: caja vía /api/cash-closures/*' } },
  { from: 'exp-pos', to: 'svc-otros', kind: 'documented', source: { doc: DATA_ACCESS_MAP_DOC, section: '§1 plano 3: pos-undo' } },
  { from: 'exp-pos', to: 'data-postgres', kind: 'documented', source: { doc: DOMAIN_MATRIX_DOC, section: 'dominio 1: RPC create_sale_v2' } },
  { from: 'exp-costos', to: 'svc-otros', kind: 'documented', source: { doc: DATA_ACCESS_MAP_DOC, section: '§1 plano 3: cost-sheet-templates' } },
  { from: 'exp-analitica', to: 'data-postgres', kind: 'documented', source: { doc: DOMAIN_MATRIX_DOC, section: 'dominio 10: report_runs + RPCs KPI' } },
  { from: 'exp-salud', to: 'api-authz', kind: 'documented', source: { doc: 'src/app/api/intelligence/route.ts', section: 'withRole(admin)' } },
  { from: 'exp-ia', to: 'svc-store-config', kind: 'documented', source: { doc: ROADMAP_DOC, section: '§2 F6a: claves IA vía puerta' } },
  // Puertas → datos
  { from: 'api-gateways', to: 'data-postgres', kind: 'documented', source: { doc: ROADMAP_DOC, section: '§2 F6: orchestrator por RPC' } },
  { from: 'svc-store-config', to: 'data-postgres', kind: 'documented', source: { doc: ROADMAP_DOC, section: '§2 F6a: RPC certificado' } },
  { from: 'svc-finanzas', to: 'data-fin-engine', kind: 'documented', source: { doc: ROADMAP_DOC, section: '§2 F7: paridad con motor fin_*' } },
  { from: 'svc-caja', to: 'data-postgres', kind: 'documented', source: { doc: ROADMAP_DOC, section: '§2 F6d: cash_closures server-side' } },
  { from: 'svc-inventario', to: 'data-postgres', kind: 'documented', source: { doc: DOMAIN_MATRIX_DOC, section: 'dominio 2: RPC register_stock_movement' } },
  { from: 'svc-recepciones', to: 'data-postgres', kind: 'documented', source: { doc: DOMAIN_MATRIX_DOC, section: 'dominio 3: RPC register_reception' } },
  { from: 'svc-productos', to: 'data-postgres', kind: 'documented', source: { doc: ROADMAP_DOC, section: '§2 F6b: PILOT-002' } },
  { from: 'svc-mensajeria', to: 'data-postgres', kind: 'documented', source: { doc: ROADMAP_DOC, section: '§2 F6c: 12 vistas sin acceso Supabase' } },
  { from: 'svc-otros', to: 'data-postgres', kind: 'documented', source: { doc: DATA_ACCESS_MAP_DOC, section: '§1 plano 3' } },
  // Datos internos
  { from: 'data-migrations', to: 'data-postgres', kind: 'documented', source: { doc: 'docs/governance/QUALITY-BASELINE.md', section: '§1 migraciones' } },
  { from: 'data-ledger', to: 'data-migrations', kind: 'documented', source: { doc: ROADMAP_DOC, section: '§2 Ledger' } },
  { from: 'data-rls', to: 'data-postgres', kind: 'documented', source: { doc: DATA_ACCESS_MAP_DOC, section: '§1 plano 4: RLS 100%' } },
  { from: 'data-audit', to: 'data-postgres', kind: 'documented', source: { doc: ROADMAP_DOC, section: '§2 F3' } },
  // Plataforma → datos/servicios
  { from: 'plat-supabase', to: 'data-postgres', kind: 'documented', source: { doc: 'docs/governance/PRODUCT-STATUS.md', section: '§1' } },
  { from: 'plat-actions', to: 'api-authz', kind: 'inferred', source: { doc: 'docs/governance/PRODUCT-STATUS.md', section: '§4: 9 workflows' } },
  { from: 'plat-vercel', to: 'exp-salud', kind: 'inferred', source: { doc: 'docs/governance/PRODUCT-STATUS.md', section: '§2: producción sobre main' } },
  // Residuales documentados (deuda activa, no canal canónico)
  { from: 'exp-transferencias', to: 'data-postgres', kind: 'documented', source: { doc: DOMAIN_MATRIX_DOC, section: 'dominio 6: sin puerta src/server' } },
  { from: 'exp-catalogo', to: 'data-postgres', kind: 'documented', source: { doc: DOMAIN_MATRIX_DOC, section: 'dominio 8: escrituras products directas ×2 vistas (cerradas en F6b salvo residuales)' } },
  { from: 'exp-herramientas', to: 'exp-pos', kind: 'inferred', source: { doc: 'src/config/viewRegistry.ts', section: 'calculator (apoyo a caja — clasificación inferred)' } },
];

/**
 * Regla determinista de salud del componente: la base documentada solo puede
 * degradarse por OIs abiertos vinculados. Nunca sube por ausencia de issues.
 *
 * Precedencia (corrección hallazgo Codex 2026-12-22):
 *   1. BLOCKED → 'unresolved' (semántica de bloqueo conservada SIEMPRE; una
 *      prioridad no puede «recuperar» la salud de un componente bloqueado).
 *   2. P0 activo → 'unresolved' (máxima atención: el hallazgo crítico prevalece
 *      sobre P1 y P2 — un componente con P0+P2 jamás queda como «attention»).
 *   3. P1/P2 activo → 'attention'.
 *   4. Solo P3 → deuda documentada (degradación suave del estado base).
 */
export function computeComponentHealth(
  seed: ComponentSeed,
  linkedItems: OpenItem[]
): ComponentHealth {
  if (linkedItems.length === 0) return seed.baseHealth;
  const active = linkedItems.filter((i) => i.active);
  if (active.length === 0) return seed.baseHealth;
  if (active.some((i) => i.status === 'BLOCKED')) return 'unresolved';
  if (active.some((i) => i.priority === 'P0')) return 'unresolved';
  if (active.some((i) => i.priority === 'P1' || i.priority === 'P2')) return 'attention';
  // Solo P3 abiertos: el componente funciona con deuda documentada.
  return seed.baseHealth === 'not_assessed' ? 'attention' : 'partially_verified';
}

/** Capas del mapa (orden y descripción fijos del modelo). */
export const MAP_LAYERS: Array<{
  id: MapComponent['layer'];
  title: string;
  description: string;
}> = [
  {
    id: 'experiencia',
    title: 'Experiencia / UI',
    description: 'Vistas y módulos reales de la aplicación (inventario de viewRegistry agrupado por dominio funcional).',
  },
  {
    id: 'api',
    title: 'API / Contratos',
    description: 'Familias de rutas API, autenticación/autorización, validación de entrada, CSRF/rate limiting.',
  },
  {
    id: 'servicios',
    title: 'Servicios de dominio',
    description: 'Servicios y puertas de dominio de src/server (patrón contracts/http/service).',
  },
  {
    id: 'datos',
    title: 'Datos / Seguridad',
    description: 'PostgreSQL/Supabase: RLS, RPCs, migraciones, auditoría, fronteras multi-tenant.',
  },
  {
    id: 'plataforma',
    title: 'Plataforma / Operaciones',
    description: 'Vercel, Supabase, Socket.io/PM2, CI, backups, monitoreo.',
  },
];

/**
 * Valida que todas las vistas citadas existan en el registry real.
 * Devuelve la lista de vistas no encontradas (para fail-closed del builder).
 */
export function findUnknownViews(seeds: ComponentSeed[], registry: RegistryView[]): string[] {
  const known = new Set(registry.map((v) => v.id));
  const unknown: string[] = [];
  for (const seed of seeds) {
    for (const view of seed.views ?? []) {
      if (!known.has(view)) unknown.push(`${seed.id}: ${view}`);
    }
  }
  return unknown;
}
