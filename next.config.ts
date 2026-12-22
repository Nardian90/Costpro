import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs";
import createNextIntlPlugin from 'next-intl/plugin';

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');

const isVercel = !!process.env.VERCEL;

const nextConfig: NextConfig = {
  // FINAL-POLISH-004: sin indicador de desarrollo ("N" flotante) — contaminaba
  // las capturas de evidencia del landing y las auditorías visuales en dev.
  devIndicators: false,
  // FIX-DEPLOY (2026-07-10): output standalone para Docker/Render.
  // FIX-VERCEL (2026-08-06): NO usar standalone en Vercel — causa
  //   "ENOENT: .next/next-server.js.nft.json" porque Vercel tiene su propio
  //   sistema de deployment y standalone no genera los archivos que Vercel espera.
  //   Solo se activa cuando NO estamos en Vercel (Docker, Render, PM2, etc).
  ...(isVercel ? {} : { output: 'standalone' as const }),
  // GATE 1 §6 — Rutas legacy: redirección a las vistas canónicas del shell
  // (el shell vive en '/' con vistas como estado + ?view=&tab=).
  // /terminal?view=X era un 404 real con emisores activos (GATE 0 P0-1).
  async redirects() {
    return [
      // /terminal?view=X preserva el destino; /terminal sin view → Inicio
      { source: '/terminal', has: [{ type: 'query', key: 'view' }], destination: '/?view=:view', permanent: false },
      { source: '/terminal', destination: '/?view=dashboard', permanent: false },
      { source: '/wiki', destination: '/?view=wiki', permanent: false },
      { source: '/cost-sheets', destination: '/?view=cost-sheets', permanent: false },
      { source: '/system/health', destination: '/?view=health', permanent: false },
      // CP-INFRA-002: redirect /pick3 retirado junto con la vista (módulo fuera del producto activo).
      { source: '/cashier/close-session', destination: '/?view=cash', permanent: false },
    ];
  },
  typescript: {
    // PERF-AUDIT (2026-10-11): en builds de medición (PERF_AUDIT_BUILD=1) el type-check
    // se omite porque su worker necesita >2GB y en contenedores pequeños agota la RAM.
    // La verificación de tipos se ejecuta aparte con `tsc --noEmit`. En cualquier otro
    // entorno el comportamiento es estricto (FIX-INF-017 se conserva).
    ignoreBuildErrors: process.env.PERF_AUDIT_BUILD === '1',
  },
  reactStrictMode: true, // FIX-INF-018
  // FIX-SPLASH-DEV-ORIGINS (2026-09-20): el matcher de Next.js compara el HOSTNAME
  // (sin protocolo) contra cada patrón (ver csrf-protection.js matchWildcardDomain).
  // Los patrones con prefijo "https://" nunca matchean → todos los chunks /_next/*
  // devolvían 403 al acceder vía el dominio preview → la app quedaba congelada en
  // el splash (el HTML cargaba pero ningún JS se hidrataba).
  // Patrón correcto: hostname puro, wildcard "*.space-z.ai" cubre cualquier sesión.
  allowedDevOrigins: [
    'localhost',
    'space-z.ai',
    '*.space-z.ai', // FIX-PREVIEW: wildcard de subdominios (cualquier preview-chat-*)
    '21.0.6.25', // GATE 1.3R.1 FIX-DEV-ORIGIN: acceso directo por IP del contenedor (LAN/preview embebido); sin esto Next 16 devuelve 403 en /_next/static y los chunks no cargan ("module factory is not available")
    '127.0.0.1',
    '0.0.0.0',
  ],
  // CP-INFRA-002b (2026-10-23): paquetes OTel, @whiskeysockets/baileys y
  // @hapi/boom retirados de serverExternalPackages junto con sus dependencias
  // (eliminadas de package.json — ya no deben trazearse en ningún bundle).
  serverExternalPackages: [
    '@google/generative-ai',
    'z-ai-web-dev-sdk',
    'crypto-js', // FIX-TRM (2026-07-05): evitar que Turbopack intente bundlear crypto-js
  ],
  // CP-INFRA-002b (2026-10-23): file tracing PRECISO para las rutas que leen
  // archivos en runtime con process.cwd() + paths dinámicos (readdirSync).
  // Los accesos dinámicos no siempre son resolubles por el tracer; estos
  // includes garantizan que cada ruta reciba EXACTAMENTE los directorios que
  // lee (knowledge/, docs/knowledge/, data/) — sin exclusiones globales.
  outputFileTracingIncludes: {
    '/api/help-docs': ['./knowledge/help/**'],
    '/api/system-health': ['./knowledge/**', './data/**', './public/architecture_audit.json', './docs/automation/**'],
    '/api/system-health/knowledge': ['./knowledge/**', './public/system_architecture.json'],
    '/api/intelligence': ['./knowledge/**', './docs/architecture_audit.json'],
    '/api/bot/chat': ['./docs/knowledge/**', './knowledge/help/**'],
    '/api/legal/retention': ['./data/**'],
    // ADNEGOCIO-ENGINEERING-CONTROL-CENTER-001 (hallazgo Codex P2, 2026-12-22):
    // /api/system/engineering-control lee en runtime (fs.readFileSync +
    // process.cwd()) el modelo generado y CADA fuente canónica declarada en
    // SOURCE_PATHS (src/lib/engineering-control/build-model.ts) para re-verificar
    // su sha256. El tracer no puede resolver esos paths computados → sin estas
    // entradas las fuentes NO se empaquetan y la frescura devolvería
    // «unverifiable» en producción en vez de detectar hash desactualizado.
    // Lista EXACTA (ni directorios completos ni ampliación global): una por
    // fuente declarada + el artefacto generado. Cualquier fuente nueva en
    // SOURCE_PATHS debe añadirse aquí junto a su test de trazado.
    '/api/system/engineering-control': [
      './src/generated/engineering-control-model.json',
      './docs/governance/OPEN-ITEMS.md',
      './docs/governance/PRODUCT-READINESS.md',
      './docs/governance/QUALITY-BASELINE.md',
      './docs/governance/PRODUCT-STATUS.md',
      './docs/governance/README.md',
      './docs/audits/ADNEGOCIO-ARCH-GLOBAL-001/ROADMAP.md',
      './docs/quality/business-rules/risk-register.json',
      './docs/quality/business-rules/RISK-REGISTER.md',
      './docs/audits/ADNEGOCIO-ARCH-GLOBAL-001/DOMAIN-MATRIX.md',
      './docs/audits/ADNEGOCIO-ARCH-GLOBAL-001/DATA-ACCESS-MAP.md',
      './src/config/viewRegistry.ts',
    ],
  },
  // CP-INFRA-HOBBY-003 (2026-11-19): el tracer de Turbopack no puede resolver
  // los paths computados de src/lib/ai/vercel-provider.ts
  // (path.join(process.cwd(), '.z-ai-config')) y, de forma conservadora, arrastra
  // el árbol COMPLETO del repo (~7400 archivos, ~226 MiB) al trace de toda ruta
  // que alcanza glm-orchestrator → vercel-provider (8 rutas de mensajería/bot).
  // Con trace >= 225 MiB (presupuesto por grupo de @vercel/next), cada una se
  // aísla como función serverless propia → 14 funciones →
  // exceeded_serverless_functions_per_deployment en el plan Hobby (límite 12).
  // La anotación /*turbopackIgnore: true*/ sobre path.join NO lo evita (solo
  // aplica a import()/require(); verificado: el conteo seguía en 14).
  // outputFileTracingExcludes actúa sobre el .nft.json final y sí lo corrige:
  // audit-evidence/ (150 MiB de artefactos de auditoría, NUNCA leídos en
  // runtime por estas rutas) es el componente dominante del catchall.
  // Excluido solo para las 8 rutas afectadas: el trace cae de ~227 MiB a
  // ~77 MiB (margen 3× bajo el presupuesto de 225 MiB) y las rutas vuelven a
  // agruparse con sus grupos de configuración. Sin exclusión global: ninguna
  // otra ruta traza audit-evidence y ningún include depende de ese directorio.
  outputFileTracingExcludes: {
    '/api/bot/chat': ['./audit-evidence/**'],
    '/api/telegram/messages/send': ['./audit-evidence/**'],
    '/api/telegram/test-bot': ['./audit-evidence/**'],
    '/api/telegram/webhook': ['./audit-evidence/**'],
    '/api/whatsapp/invitations': ['./audit-evidence/**'],
    '/api/whatsapp/invitations/import': ['./audit-evidence/**'],
    '/api/whatsapp/messages/send': ['./audit-evidence/**'],
    '/api/whatsapp/test-bot': ['./audit-evidence/**'],
  },
  images: {
    // FIX CALIDAD (2026-10-06, feat/landing-product-demo): Next 16 restringe
    // los valores de `quality` por imagen a esta lista (default [75]). Las
    // capturas del landing (public/landing/capturas) son screenshots con
    // texto de UI: a q75 sharp emborrona las letras. Se habilita q90 para
    // FeatureVisual (src/components/landing/FeatureVisual.tsx).
    qualities: [75, 90],
    remotePatterns: [
      {
        protocol: 'https',
        hostname: '*.supabase.co',
        pathname: '/storage/v1/object/public/**',
      },
      {
        protocol: 'https',
        hostname: '*.googleusercontent.com',
      },
    ],
  },
  experimental: {
    optimizePackageImports: ['lodash', 'd3', '@e965/xlsx'],
  },
  // PERF-AUDIT (2026-10-11): reservado para afinar límites de memoria de build en
  // entornos pequeños. Nota verificada: en Next 16.3.3 la clave `turbopack.memoryLimit`
  // NO es reconocida (warning de config inválida), por lo que no se aplica ninguna
  // opción por defecto. Los builds de medición usan --debug-build-paths (selectivos),
  // que caben en la RAM disponible. Ver docs/audits/COSTPRO-PERFORMANCE-AUDIT.md §4.2.
};

// Bundle analyzer wrapper — activated via ANALYZE=true env var
const withBundleAnalyzer = (typeof process !== 'undefined' && process.env.ANALYZE === 'true')
   
  ? require('@next/bundle-analyzer')({ enabled: true })
  : (config: NextConfig) => config;

// Sentry wrapper — https://docs.sentry.io/platforms/javascript/guides/nextjs/
const withSentry = withSentryConfig(nextConfig, {
  org: "costpro",
  project: "costpro-enterprise",

  // Only print logs for uploading source maps in production builds
  silent: true,

  // Upload source maps for better stack traces (disabled in dev)
  sourcemaps: {
    disable: process.env.NODE_ENV === 'development',
  },

  // Wider patterns for source maps
  widenClientFileUpload: true,

  // Disable automatic tunnel route creation (we handle it manually via /api/monitoring)
  tunnelRoute: undefined,

  // FIX-DEPRECATION (2026-07-04): automaticVercelMonitors moved to webpack config
  // and is not supported with Turbopack. Disable completely to remove warning.
  // When we switch to webpack, use: webpack: { automaticVercelMonitors: false }
  // For now with Turbopack, we omit it entirely.
});

export default withBundleAnalyzer(withNextIntl(withSentry));
