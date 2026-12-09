# B-4 — Deuda técnica frontend y rendimiento (informe de subagente)

> Subagente Task B-4 sobre `main e11b5257e`. Base medida: 859 .tsx (649 components, 454 views, 27 app) · 1.337 .ts · 117 hooks · 641 useEffect. MEDIDO = conteo exacto reproducible; POTENCIAL = requiere profiling.

## 1. Componentes grandes (top 15)

WorkersView.tsx **4.147** · CashReportView **3.546** · StoreDashboardView **3.255** · ReceivedServicesView **2.604** · StorefrontPage **2.440** · ExchangeIntelligenceView **2.150** · POSExpressMode **2.060** · ProductionOrdersView **2.005** · DocumentConfigView **1.898** · CostSheetTemplateExplorer 1.689 · ChatBot 1.684 · InventoryView 1.622 · POSCartCheckoutPanel 1.618 · ReceptionDetailsModal 1.611 · DynamicAnalyticsCenter 1.559.

**54 .tsx >800 líneas** (76 archivos .tsx+.ts >800).

## 2. Hooks grandes / multi-responsabilidad

useStoreAnalytics 617 (16 interfaces + 16 map/filter/reduce + supabase) · useProducts 522 (**10 useQuery + 2 fetch nativos — doble mecanismo en un hook**) · useReportState 494 (useReducer + 15 useCallback + fetch) · useMasterCatalog 493 (14 queries) · useUsers 433 (6 queries + 5 fetch) · useProductCostSheet 407 · **useCostSheetActions 406 (9 useState + 6 useEffect + 1 fetch + 11 useCallback + 3 useMemo)** · useClassifier 376 · useDuplicateDocumentV2 362 · useReceptions 352.

## 3. Duplicación

- Backups versionados: `src/middleware.ts.bak`, `src/app/layout.tsx.bak.1782273355`, `src/validation/schemas.ts.old`.
- Pares de componentes con nombre idéntico (divergentes): PriceSelectorModal (modals 86 / pos 103 — 93 líneas distintas), PaymentRowsEditor (378/308 — 558 distintas), BarcodeScanner (130/223 — 277), ConfirmDialog ×3 (ui 140 / ofertas 50 / cost_sheet 8), CommandPalette (landing 330 / ui 394).
- Espejo WhatsApp/Telegram: mismas 5+1 vistas duplicadas (Config, Conversations, Dashboard, Group, Invitations, Hub) = **5.180 líneas**; TelegramHubView.tsx vive dentro de views/whatsapp/.
- use-toast.ts (193, huérfano) coexiste con ui/useToast.ts + sonner.

## 4. Código muerto — 59 huérfanos ≈ 10.052 líneas (verificados)

Método: grep de imports del basename + re-verificación de menciones en src/tests/e2e/scripts; limitaciones documentadas (barrels, rutas dinámicas).

Top: CostSheetParallelExpert 643 · ExecutiveDemoView 412 · MultiStoreDashboardView 476 · PerformanceKpi 469 · CostSheetComparisonTable 386 · CostSheetActionsPanel 362 · CostSheetSidePanel 315 · CostSheetForm 266 · OCCView 274 (retirada explícita TerminalShell:104) · CostSheetMasterRing 248 · TenantConfigView 239 · CostSheetSidebarNav 180 · use-toast 193 · useFCPriceSync 196 · … + **14 componentes shadcn stock sin uso (2.594 líneas: sidebar 731, chart 354, context-menu 253, menubar 277, carousel 241…)**.

**Hallazgo estructural: el módulo cost_sheet concentra 15 huérfanos ≈3.362 líneas** — una generación anterior del módulo convive con la actual.

## 5. Dependencias

- **4 sistemas de gráficos**: recharts ^2.15.4 (14 usos) · echarts+echarts-for-react (1) · d3 ^7.9 (2) · chart.js+react-chartjs-2 (**0 usos**).
- Excel/CSV duplicado: @e965/xlsx (8) + xlsx-js-style (1) + papaparse (4) + csv-parse (1).
- Escaneo: @zxing/browser+library + html5-qrcode + qrcode + jsbarcode.
- Animación: framer-motion (109 archivos) + gsap (1). 3D: three (2) + @react-three/fiber (**0**).
- Storage local: dexie (29) + localforage (1).
- IA: 5 paquetes (ai, @ai-sdk/google, @ai-sdk/openai-compatible, @google/generative-ai, z-ai-web-dev-sdk).
- **Declaradas sin import (≥8)**: chart.js, react-chartjs-2, @react-three/fiber, @mdxeditor/editor, @reactuses/core, magicast, fflate, js-yaml (fijada por override).
- **8 @types/* en dependencies runtime** (@types/crypto-js, d3, js-yaml, lodash, papaparse, qrcode, react-syntax-highlighter, uuid).
- Deps de servidor en el manifiesto frontend: pg, ioredis, sharp, socket.io(+client), dotenv, @upstash/*.
- Sin moment.js (date-fns v4 ×46 — correcto).

## 6. Rendimiento

- "use client": 101 archivos con directiva (80/649 components); matiz: TerminalShell.tsx:90-126 carga TODAS las vistas con next/dynamic ssr:false → la mayoría del árbol renderiza en cliente por herencia.
- **useEffect con fetch**: 101 llamadas fetch en cliente (123 archivos) vs **AbortController solo en 7 archivos** → ~98% sin cancelación (POTENCIAL el impacto, MEDIDO el patrón).
- Imágenes: 41 `<img` vs 15 archivos con next/image (ejemplos: WhatsAppConfigView:163 QR, ChatBot:1385+, CreateProductModal:407).
- Dynamic imports: 135 dynamic( + 524 await import( — code-splitting por vista correcto.
- Virtualización: react-virtual en 9 archivos; **POTENCIAL**: CashReportView 3.546 / ReceivedServicesView 2.604 sin virtualizador.
- Bundle gate existe y corre en CI (scripts/bundle-gate/).

## 7. Estado global

- Zustand 9 stores (cart 485 con persist, cost-sheet, ui 243, auth 435, session, submayor, screensaver, scenario, workDatePrefs) · React Query 166 archivos (445 queryKeys — dominante, vía hooks/api) · Contexts 7 (2 propios + shadcn) · Dexie 29 archivos.
- Duplicación servidor-cliente (POTENCIAL solapamiento): carrito persistido local + estado servidor; SyncProvider + modal de conflictos; ViewType union con ~80 IDs incluyendo vistas retiradas ('pick3-intelligence', 'wallet', 'bank-reconciliation').

## 8. i18n

- next-intl v4: es.json 981 claves / en.json 980 (drift 1: apiErrors.storeTenantMismatch solo es).
- **Adopción 27% deficitaria: 267 claves sin consumidor**; terminal usa el hook en 88/440 archivos (20%); **landing 0% con 98 claves definidas** (todo hardcodeado).
- Ejemplos hardcodeados: layout.tsx:323 (ternario manual existiendo skipLink), ProblemSection.tsx:213, StateRenderer.tsx:27/40, ChatBot.tsx:1158, FCTemplatePicker.tsx:208, CommandPalette.tsx:367, ProductActionsMenu.tsx:155.
