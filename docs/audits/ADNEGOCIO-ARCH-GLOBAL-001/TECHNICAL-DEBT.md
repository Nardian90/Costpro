# TECHNICAL-DEBT — Deuda técnica frontend y backend (2026-12-09)

> Síntesis; evidencia completa con archivo:línea y método en `evidence/informes-subagentes/B-4-frontend-deuda.md`. Se distingue MEDIDO (conteo reproducible) de POTENCIAL (requiere profiling).

## 1. Frontend — tamaño y estructura (MEDIDO)

- **54 componentes >800 líneas** (top: WorkersView 4.147 · CashReportView 3.546 · StoreDashboardView 3.255 · ReceivedServicesView 2.604 · StorefrontPage 2.440). 76 archivos .tsx+.ts >800.
- **Hooks multi-responsabilidad:** useStoreAnalytics 617 · useProducts 522 (10 useQuery + 2 fetch — doble mecanismo) · useReportState 494 · useMasterCatalog 493 · useUsers 433 (6+5) · useCostSheetActions 406 (9 useState + 6 useEffect + 11 useCallback).
- La carga del terminal usa `next/dynamic ssr:false` para TODAS las vistas (TerminalShell:90-126) — code-splitting correcto, pero convierte el árbol en cliente por herencia.

## 2. Código muerto (MEDIDO — método con limitaciones documentadas)

- **59 huérfanos ≈ 10.052 líneas** verificados sin importadores (re-verificados contra src/tests/e2e/scripts). Concentración estructural: **módulo cost_sheet viejo = 15 archivos ≈3.362 líneas** conviviendo con el actual.
- **14 componentes shadcn stock sin uso (2.594 líneas)**: sidebar 731, chart 354, menubar 277, context-menu 253, carousel 241, form 167, navigation-menu 168, pagination 127…
- Backups versionados: `src/middleware.ts.bak`, `src/app/layout.tsx.bak.1782273355`, `src/validation/schemas.ts.old`.
- Rutas API muertas: `/api/receive-to-warehouse`, `/api/diag-splash` (0 referencias en app).
- ViewType union con ~80 IDs incluyendo vistas retiradas ('pick3-intelligence', 'wallet', 'bank-reconciliation').

## 3. Duplicación (MEDIDO)

| Duplicación | Magnitud |
|---|---|
| Espejo WhatsApp/Telegram (mismas 5+1 vistas ×2) | **5.180 líneas** (+ TelegramHubView dentro de carpeta whatsapp) |
| Pares de componentes homónimos divergentes | 5: PriceSelectorModal (93 líneas de diff), PaymentRowsEditor (558), BarcodeScanner (277), ConfirmDialog ×3, CommandPalette ×2 |
| 2 sistemas de plantillas de costos | cost-sheet-templates vs store-cost-templates |
| Catálogo dual | src/server/productos (689) vs services/catalog-service.ts (571) |
| Hook toasts duplicado | use-toast.ts (huérfano) vs ui/useToast + sonner |
| Generación PDF | 3 capas (lib/export ×15, lib/legal ×4, componentes navegador) |
| Caja | CashReportView 3.546 + /api/cash-report 775 + lib/cash-report |
| IPV local | lib/ipv 23 archivos duplicando costEngine/StockService/catálogo |

## 4. Dependencias (MEDIDO contra package.json + imports reales)

- **4 sistemas de gráficos declarados** — recharts (14 usos), echarts (1), d3 (2), chart.js+react-chartjs-2 (**0 usos**).
- 2 librerías XLSX (@e965/xlsx 8 usos + xlsx-js-style 1) + 2 CSV (papaparse 4 + csv-parse 1).
- Escaneo ×4 paquetes (@zxing/browser+library, html5-qrcode, qrcode, jsbarcode); animación framer-motion (109 archivos) + gsap (1); 3D three (2) + @react-three/fiber (**0**).
- **≥8 declaradas sin ningún import**: chart.js, react-chartjs-2, @react-three/fiber, @mdxeditor/editor, @reactuses/core, magicast, fflate, js-yaml.
- **8 @types/* en dependencies runtime** (los demás están en devDependencies).
- Deps de servidor en el manifiesto frontend (monolito): pg, ioredis, sharp, socket.io(+client), dotenv, @upstash/*.
- IA: 5 paquetes de IA coexistiendo.
- Positivo: sin moment.js (date-fns v4 ×46), uuid vigente, overrides de seguridad (js-yaml, dompurify, nanoid, ws) activos, bundle-gate en CI.

## 5. Rendimiento (MEDIDO el patrón / POTENCIAL el impacto)

- **101 llamadas fetch en cliente sin AbortController** (solo 7 archivos lo usan) — respuestas tras desmontaje.
- **41 `<img>`** vs 15 archivos con next/image (QR de WhatsApp, avatares ChatBot, CreateProductModal…).
- Virtualización presente en 9 archivos (react-virtual); **POTENCIAL**: CashReportView/ReceivedServicesView (2.600-3.500 líneas) sin virtualizador.
- Dynamic imports: 135 dynamic( + 524 await import( — aprovechados.
- 641 useEffect en src (101 fetch) — el patrón de carga manual sigue vivo junto a react-query.

## 6. Estado global (MEDIDO)

- React Query dominante (166 archivos, 445 queryKeys, hooks/api como capa correcta).
- Zustand 9 stores (2 con persist: cart, cost-sheet) — el carrito persistido localmente duplica estado de negocio del servidor (POTENCIAL divergencia offline/online).
- Dexie 29 archivos (outbox sync + catálogo IPV paralelo).
- 7 contexts (2 propios).

## 7. i18n (MEDIDO)

- es 981 claves / en 980 (drift 1). Adopción: terminal 88/440 archivos (20%), **landing 0% con 98 claves definidas**, 267 claves sin consumidor (27%).
- Strings hardcodeados extendidos (30+ ejemplos: layout.tsx:323 ternario manual existiendo skipLink, StateRenderer, ChatBot, CommandPalette, DynamicAnalyticsCenter…).

## 8. Backend — deuda específica (de informes B-2/B-3 + BD)

- 67 rutas escriben directo sin RPC/servicio (≈51 service-role) — H-06.
- 18 rutas con `createClient` inline + 6 con singleton anon en server — H-24.
- 3 estilos de manejo de errores ERR_*→HTTP sin helper global.
- Zod: 15 `.strict()` vs 27 `.passthrough()`; 11 escrituras sin Zod — H-11.
- 2 rutas muertas + 2 RPCs deprecated ×2 firmas + familia pick3 en BD.
- 5 TODOs textuales en src/ (3 pick3, inflation_impact, 'PEDRO INFANTE').
- 235 archivos con TODO/FIXME (risk-scan hygiene — incluye scripts y docs).

## 9. Qué NO es deuda (excepciones legítimas)

- Lecturas directas declaradas (allowlist con línea base decreciente).
- Auth Supabase desde UI.
- Monolito Next con deps de servidor: decisión de despliegue (custom server Socket.io), no defecto — señalar solo el riesgo de superficie de instalación.
- El uso masivo de dynamic ssr:false en TerminalShell: trade-off consciente por aislamiento de vistas.
