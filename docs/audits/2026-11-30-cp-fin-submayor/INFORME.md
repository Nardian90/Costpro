# INFORME FINAL — MISIÓN CP-FIN-SUBMAYOR-001

**Submayor Contable por Movimientos, trazabilidad y consulta de asientos**

**Fecha:** 2026-11-30 · **Rama:** `feat/submayor-contable-20261130` (base `main` @ `5e43321b1`) · **PR:** independiente, SIN fusionar (el propietario revisa antes de integrar).
**Alcance:** Dashboard → Estados Financieros → Motor de partida doble · Información automática.

**Restricción arquitectónica cumplida:** NO se creó un segundo motor contable, NO se introdujo un catálogo tradicional de cuentas, NO se duplicó información y NO se alteró ningún registro histórico. Todo lo implementado es una capa de **consulta de solo lectura** (RPC `STABLE`) sobre el mayor ya generado por el motor de partida doble existente.

---

## 1 · Diagnóstico de la estructura contable existente (FASE 1)

Cómo funciona el motor auditado (migraciones base `20261113120000`/`20261113120100` + endurecimientos F2–F5 y CP-FIN-001…005):

| Pregunta de la misión | Respuesta verificada en el código |
|---|---|
| ¿Cómo se generan los asientos? | Triggers sobre las tablas operativas (`fin_trg_transactions`, `fin_trg_receipts`, …) llaman `fin_post_document_safe` → `fin_post_document`: métricas (`fin_compute_metrics`) → regla (`fin_resolve_rule`) → plantillas (`fin_apply_templates`) → INSERT de `fin_entries` (asiento) + `fin_movements` (partidas). Idempotencia por `(document_type, document_id, event, payment_ref)`; desbalance > 0,01 → `ERR_UNBALANCED` → queda en `fin_posting_errors` SIN bloquear la operación comercial. |
| ¿Qué tipos originan contabilizaciones? | 14 tipos documentales reales (`fin_document_types`); 10 con regla activa por defecto: VENTA, DEVOLUCION_VENTA, RECEPCION, SERVICIO_RECIBIDO, VALE_SALIDA, AJUSTE_INVENTARIO, COMISION, NOMINA, FLUJO_CAJA (+ TRANSFERENCIA: expresamente SIN efecto económico). Eventos: `reconocimiento`, `pago`, `anulacion`, `apertura`, `ajuste_manual`. |
| ¿Cómo se determinan Debe/Haber? | Cada plantilla de `fin_rule_versions.movements` declara `categoria` + `sentido` (débito/crédito) + `origen` (métrica o constante) + `condicion`. La validación `fin_validate_rule_movements` impide reglas descabalgadas y el motor exige equilibrio por asiento. |
| ¿Relación con el documento original? | `fin_entries.document_type/document_id/document_number` (identificador REAL; NULL solo en aperturas/ajustes manuales) + `payment_ref` para asientos de pago + `movements_snapshot` (plantillas aplicadas) y `traza` por línea (métrica, condición, fuente del costo). |
| ¿Cuentas o categorías contables? | `fin_categories`: catálogo de 38+ **categorías económicas** (clase activo/pasivo/patrimonio/ingreso/gasto + grupo), ámbito global o por tienda. Es la clasificación vigente del sistema — el submayor la reutiliza tal cual (restricción de la misión). |
| ¿Tiendas, monedas, períodos, estados? | Multitienda por `store_id`; moneda contable CUP (`amount_cup` GENERATED con tasa documental) + `amount_origin/currency_origin` para el nominal original (FIN-009: nunca se mezclan); período por `economic_date` (fecha contable) y `posted_at` (generación); estados `posted/reversed`. |
| ¿Anulaciones y reversos? | Anulación = **asiento compensatorio** con `reversal_of` (nunca UPDATE del histórico); reversión parcial custodiada por `fin_entry_reversal_residual` y `fin_t12_block_receipt_annulment` (F5). |
| ¿Cómo se alimentan los Estados Financieros? | `fin_get_balance_sheet` / `fin_get_income_statement` / `fin_get_dashboard` agregan `fin_movements` por categoría con naturaleza (activo/gasto = débito−crédito; resto = crédito−débito), **solo de la generación activa** (`fin_active_generation`, regla FIN-015). El drilldown actual (`fin_get_category_detail`, 20 filas por página en `CategoryDetailPanel`) SE CONSERVA intacto. |

## 2 · Nueva experiencia implementada y ubicación

**Vista independiente** `fin-submayor` — *Submayor Contable por Movimientos* (deep-link `/?view=fin-submayor`), dentro del área de Estados Financieros:

- **Acceso 1:** botón «**Consultar submayor**» en la barra de filtros de Estados Financieros (todas las pestañas), que hereda el período ya aplicado.
- **Acceso 2:** botón «**Ver todos los movimientos**» en el panel de drilldown de categoría (hereda cuenta + rango: corte histórico del balance o período del rendimiento).
- **El resumen de los últimos 20 movimientos se CONSERVA** (restricción explícita): es un acceso adicional, no un reemplazo.

### Filtros combinables (FASE 2.A)
Tipo de movimiento (multi-selección por chips — criterio principal), rango de fechas (**default: mes en curso**, jamás histórico ilimitado), tienda (membresías del usuario; el gate real vive en el RPC), estado de contabilización (todos/contabilizados/reversados), evento, moneda original (CUP/USD/EUR/MLC), cuenta o clasificación, documento/referencia y búsqueda por concepto. Acciones «Consultar» (aplica; no consulta por tecla) y «Restablecer». **La selección se conserva durante la navegación y el regreso desde el detalle** (store de sesión `submayor-store`, sin persist).

### Estructura del submayor (FASE 2.B/2.C)
Tabla contable con una fila **por partida** (los asientos jamás se colapsan): Fecha · Referencia (asiento + evento) · Documento origen · Tipo · Concepto · **Cuenta o clasificación** · **Contrapartida** (las OTRAS categorías del mismo asiento, calculadas por el RPC sobre TODAS sus líneas) · **DEBE (CUP)** · **HABER (CUP)** — columnas independientes alineadas a la derecha · **Saldo acumulado** por cuenta (naturaleza-aware) · Acciones. Separación visual entre asientos (borde + referencia en la primera partida del grupo). Contrapartidas reales: p. ej. la línea de ingreso de una venta muestra como contrapartidas el cobro y el par costo/inventario — **sin inventar asientos**: todo procede de las reglas configuradas y de los datos registrados.

## 3 · Componentes modificados y reutilizados

| Tipo | Archivo | Papel |
|---|---|---|
| Nuevo | `supabase/migrations/20261130120000_cp_fin_submayor.sql` (+ rollback) | 3 RPC STABLE de solo lectura |
| Nuevo | `src/app/api/fin/statements/{subledger,entry-detail,entries-by-document}/route.ts` | 3 rutas `withAuth` (patrón category-detail) |
| Nuevo | `…/financial_statements/submayor/` — `SubledgerView`, `SubledgerTable`, `EntryDetailDialog`, `VerContabilizacionAction`, `submayor-api`, `subledger-exporters`, `origin-navigation`, `types` | La experiencia completa |
| Nuevo | `src/store/submayor-store.ts` | Conservación de filtros (sesión) |
| Modificado | `src/store/index.ts` | ViewType `fin-submayor` + contexto `finOriginDocNavContext` |
| Modificado | `TerminalShell.tsx`, `navigation-definition.ts`, `gate1-navigation.test.ts` | Registro de la vista (carga dinámica, `VALID_VIEWS`, clasificación contextual) |
| Modificado | `FinancialStatementsView.tsx` | Botón «Consultar submayor» |
| Modificado | `CategoryDetailPanel.tsx` | «Ver todos los movimientos» + «Contabilización» por fila (el resumen de 20 intacto) |
| Modificado | `ReceptionsHistoryView.tsx`, `ReceivedServicesView.tsx`, `SalesHistoryView.tsx` | Acción «Ver contabilización» + consumo del contexto «Ver documento» |
| Regenerado | `audit-evidence/INFRA-011/e2e-migrations-manifest.json` | Manifiesto determinista (240 migraciones; `--check` MATCH) |

**Reutilización:** capa de fetch idéntica a `fin-api.ts`; exportadores following `movement-exporters.ts` (XLSX con números reales + jsPDF/autoTable con encabezados repetidos y pie por página); navegación a documentos por los mecanismos existentes (`saleDetailNavContext`, `handleViewDetailsById` de recepciones, modal de detalle de servicios); etiquetas/moneda con `formatLabeledCurrency`; períodos con `havanaNow/toDateInputValue`.

## 4 · Tipos de movimiento con trazabilidad habilitada

- **Trazabilidad completa (asiento ↔ documento real, ambos sentidos):** VENTA (Historial de Ventas), RECEPCION (Recepciones — abre el detalle real reutilizando `handleViewDetailsById`), SERVICIO_RECIBIDO (Servicios Recibidos — abre su modal de detalle; si el documento ya no existe, se informa y la información contable se conserva).
- **Trazabilidad de contabilización (asiento completo desde la vista operativa):** VENTA, RECEPCION y SERVICIO_RECIBIDO (botón «Ver contabilización» por fila) — más cualquier fila del submayor y del drilldown de categoría.
- **Navegación al módulo origen:** DEVOLUCION_VENTA, VALE_SALIDA, AJUSTE_INVENTARIO, FLUJO_CAJA, TRANSFERENCIA, ORDEN_COMPRA, COMISION (aterriza en la vista del módulo con aviso explícito; la apertura directa del detalle quedó documentada como limitación).
- Todos los tipos son filtrables y consultables en el submayor; asientos sin documento (aperturas/ajustes manuales) se identifican como tales.

## 5 · Funcionamiento de las contrapartidas

1. El RPC `fin_get_subledger` agrega, para cada (asiento, cuenta), las **otras categorías del mismo asiento** sobre TODAS sus líneas (aunque el filtro de cuenta excluya algunas): la contrapartida es un hecho del asiento completo.
2. Caso venta: la línea `ING_VENTAS` muestra como contrapartidas `ACT_EFECTIVO_CUP`/`ACT_BANCOS` y el par `GAS_COSTO_VENTAS`/`ACT_INVENTARIO`; navegando al asiento (o con filtro de cuenta `ACT_INVENTARIO`) se ven ambas piernas — reconocimiento del ingreso y reconocimiento del costo — **relacionadas y navegables** desde el mismo documento de origen.
3. Caso recepción: `ACT_INVENTARIO` (débito) ↔ `PAS_CXP_PROV` (crédito) + los asientos de `pago` posteriores del mismo documento (sección «Asientos relacionados de la misma operación» en el detalle, con etiqueta `mismo_documento`).
4. Caso servicio recibido: `GAS_SERVICIOS` ↔ `PAS_SERV_PEND` y sus pagos.
5. Las cadenas de reversión se muestran con etiquetas `reversa_de` / `reversado_por`. **Ninguna contrapartida se inventa:** si el asiento solo toca una cuenta, la columna muestra «—».

## 6 · Exportaciones implementadas (FASE 7)

- **PDF** («SUBMAYOR CONTABLE POR MOVIMIENTOS», horizontal A4): identidad ADNegocio + motor de partida doble, establecimiento, tipo(s) de movimiento, período, generación contable, moneda contable, fecha/hora de generación, tabla completa (Fecha · Tipo/Evento · Documento · Cuenta · Contrapartida · DEBE · HABER · Saldo acumulado · Concepto), totales, **resumen de comprobación de partida doble** (partidas, asientos, Debe, Haber, diferencia, equilibrados/desequilibrados, incidencias, saldos inicial/final con cuenta única) y desglose por moneda original (FIN-009). Paginación con encabezados repetidos (`showHead: 'everyPage'`), filas jamás cortadas por autoTable y pie por página con identidad + «Página N de M».
- **Excel** (`.xlsx`): hoja «Submayor» (una fila por partida con TODAS las columnas + bloque de totales) y hoja «Resumen» (por tipo documental, por moneda original y comprobación de partida doble), números reales por celda con formato monetario y paneles congelados.
- Ambas exportan **TODAS las filas que cumplen los filtros activos** (nunca solo las visibles): `fetchAllSubledgerRows` pagina el servidor completo con verificación de integridad (sin duplicados; exportadas = total; **aborta sin archivo parcial** si falla).

## 7 · Resultados de pruebas (FASE 10)

| Suite | Resultado |
|---|---|
| `cp-fin-submayor-migration.test.ts` (contrato estático de la migración: solo lectura, FIN-015, gate F2, Debe/Haber, contrapartidas, saldo naturaleza-aware, FIN-009, paginación, ACL, rollback) | **14/14 PASS** |
| `fin-submayor-view.test.tsx` (consulta inicial mes en curso, indicadores, Debe/Haber separados, contrapartidas, agrupación por asiento, filtros combinables solo con «Consultar», conservación de filtros al volver, detalle por entry_id real, «Ver más» con offset, estados vacío/error, integridad de la exportación con aborto) | **10/10 PASS** |
| `fin-entry-detail-dialog.test.tsx` (encabezado + partidas + regla, EQUILIBRADO, **DESEQUILIBRADO nunca presentado como correcto**, relacionados navegables, «Ver documento» con ID real, moneda original registrada/«no registrado», Escape, modo documento 0/1/N asientos) | **10/10 PASS** |
| Regresión financiera: `financial-statements-view`, `financial-statements-category-detail`, `financial-statements-movement-exports`, `fin-navigation`, `cp-fin-partida-doble-migration` | **49/49 PASS** |
| Regresión vistas tocadas: `reception-details-modal-currency`, `payments-modal-auth-contract`, `iteration-14-b8`, `iteration-15-b10`, `adn008-create-service-modal` | **93/93 PASS** |
| Regresión navegación completa (`src/__tests__/navigation/`) | **250/250 PASS** |
| TypeScript (`tsc --noEmit`) | **0 errores** |
| ESLint (archivos tocados) | **0 errores** (solo warnings preexistentes de refactor incremental `<Button>`) |
| Gates locales: SEC-003 (rutas con auth) · SEC-TS · security-contract estático (Capa A/B/C, 0 divergencias) · CP-INFRA-020 (destructivos) · manifiesto E2E `--check` | **TODOS PASS** |

Escenarios de aceptación §1–§12 cubiertos por las suites: ventas con ingreso+costo (contrapartidas y agrupación), recepciones con inventario+CxP, contabilización desde una recepción sin pasar por el submayor (botón en la vista), documento original desde el asiento (VENTA/RECEPCION/SERVICIO_RECIBIDO real), rango de fechas, tienda+tipo combinados, Debe=Haber por asiento (comprobación), monedas sin mezcla (desglose por moneda + CUP contable), exportación completa con integridad, filtros conservados al regresar, histórico intacto (RPC STABLE sin escrituras — verificado por el test estático), permisos (gate F2 en los 3 RPC) y paginación server-side (limit 50/200, window completa para el saldo).

## 8 · Problemas encontrados y limitaciones pendientes

1. **Apertura directa del detalle desde el submayor** disponible para VENTA/RECEPCION/SERVICIO_RECIBIDO; el resto de tipos aterriza en la vista de su módulo con aviso explícito (limitación documentada, ampliable por tipo con el mismo patrón de contexto).
2. **Build de producción local no ejecutable en el sandbox** (OOM del entorno de 4 GB — limitación ya conocida del entorno y documentada en sesiones previas); el CI de GitHub lo ejecuta con 4 GB dedicados.
3. **`fin_posting_errors` no está expuesta como lista** en el submayor: hoy se muestra el **contador** de documentos con incidencias pendientes del filtro; la vista de reproceso vive en Configuración de Documentos (donde ya existe).
4. **La prueba E2E aislada de la nueva vista** queda como paso posterior al merge de la migración (el flujo E2E aplica migraciones a la BD aislada desde el manifiesto regenerado); la cobertura actual es vitest (34 pruebas nuevas) + gates estáticos.
5. **Saldo acumulado multi-cuenta:** se calcula por cuenta (naturaleza-aware) dentro del conjunto filtrado; el saldo inicial/final del período se muestra solo con filtro de cuenta única (un submayor multi-cuenta no tiene UN saldo único — decisión contable, no técnica).
6. La migración **no se ha aplicado a producción** (ni a la BD aislada): queda pendiente la aplicación autorizada por el propietario tras revisar el PR (el flujo canónico ya establecido la aplica una sola vez con evidencia).

---

### Contraste explícito con las restricciones de la misión

- No se reemplazó el motor contable (solo lectura: sin INSERT/UPDATE/DELETE sobre `fin_*` — verificado por test).
- No se inventaron asientos ni contrapartidas (todo proviene de `fin_entries`/`fin_movements`; sin asiento → estado explícito).
- No se duplicó información (consulta en vivo del mayor; ningún snapshot nuevo).
- No se alteraron movimientos históricos (RPC `STABLE`; sin persistencia).
- No se introdujo catálogo de cuentas incompatible (se reutiliza `fin_categories`).
- No se eliminó la consulta de los últimos 20 movimientos (intacta en `CategoryDetailPanel`).
- Ninguna contabilización desequilibrada se presenta como correcta (badge DESEQUILIBRADO + advertencia + `equilibrado=false` del RPC).
