export interface ViewRegistryItem {
  id: string;
  route: string;
  description: string;
  actions: string[];
}

export const VIEW_REGISTRY: ViewRegistryItem[] = [
  {
    id: "estructura-costo",
    route: "/?view=estructura-costo",
    description: "Estructura de costo del producto: base, transportación, manipulación, comisiones, servicios, variación cambiaria.",
    actions: ["filter_date", "export"],
  },
  {
    id: "costeo-dinamico",
    route: "/?view=costeo-dinamico",
    description: "Costeo dinámico por absorción. Calcula el costo real de reposición del inventario.",
    actions: ["simulate_rate", "commit_prices", "rollback_prices"],
  },
  {
    id: "chat",
    route: "/?view=chat",
    description: "Chat con Darian, el asistente IA de ADNegocio. Consulta costos, ventas, busca productos, navega vistas y ejecuta acciones.",
    actions: ["ask_question", "search_entity", "get_cost_summary", "get_sales_summary", "open_view"]
  },
  {
    id: "calculator",
    route: "/?view=calculator",
    description: "Calculadora Pro con historial persistente, memoria (M+/M-/MR/MC), desglose de billetes automático y configuración de denominaciones.",
    actions: ["open_view"]
  },
  {
    id: "dashboard",
    route: "/?view=dashboard",
    description: "AI Command Center de ADNegocio: conversa con Darian (asistente IA), consulta costos y ventas, busca productos y ejecuta acciones. Acciones recientes para reanudar trabajo.",
    actions: ["ask_question", "search_entity", "get_cost_summary", "open_view", "fill_form", "export_document"]
  },
  {
    id: "store-dashboard",
    route: "/?view=store-dashboard",
    description: "Dashboard consolidado de la tienda activa: tabs Resumen (KPIs, insights, tendencia), Productos (qué comprar/descontinuar) y Comportamiento (pagos, horarios).",
    actions: ["view_kpis", "refresh_data", "generate_oc"]
  },
  {
    id: "cost-sheets",
    route: "/?view=cost-sheets",
    description: "Gestión de fichas de costo para productos procesados y servicios.",
    actions: ["create", "edit", "delete", "export", "duplicate", "generate_annex"]
  },
  {
    id: "ipv",
    route: "/?view=ipv",
    description: "Índice de Precios de Venta (IPV) y reportes de transferencias bancarias.",
    actions: ["view_reports", "process_transfers"]
  },
  {
    id: "pos",
    route: "/?view=pos",
    description: "Punto de Venta para realizar facturación y ventas directas.",
    actions: ["process_sale", "scan_product"]
  },
  {
    id: "listado-precios",
    route: "/?view=listado-precios",
    description: "Listado de precios: consulta los productos con stock > 0 de la tienda activa, filtra por rango de SKU y genera el PDF con vista previa fiel.",
    actions: ["view_prices", "export_price_list_pdf"]
  },
  {
    id: "sales_catalog",
    route: "/?view=sales_catalog",
    description: "Catálogo de Ventas: tabla previsualizada de venta tipo Excel con precios, descuentos, formas de pago y selección de unidad de medida por producto.",
    actions: ["bulk_sale", "set_prices", "set_discounts", "set_payments"]
  },
  {
    id: "sales",
    route: "/?view=sales",
    description: "Historial y listado de ventas realizadas.",
    actions: ["view_details", "void_sale", "export_list"]
  },
  {
    id: "catalog",
    route: "/?view=catalog",
    description: "Catálogo maestro de productos y servicios.",
    actions: ["create_product", "edit_product", "delete_product"]
  },
  {
    id: "inventory",
    route: "/?view=inventory",
    description: "Control de existencias y niveles de stock por almacén.",
    actions: ["adjust_stock", "view_history"]
  },
  {
    id: "recepcion",
    route: "/?view=recepcion",
    description: "Proceso de recepción de mercancía y entrada al almacén.",
    actions: ["register_entry"]
  },
  {
    id: "transferencias",
    route: "/?view=transferencias",
    description: "Gestión de traslados de productos entre almacenes o tiendas.",
    actions: ["create_transfer"]
  },
  {
    id: "legal",
    route: "/?view=legal",
    description: "Módulo de normativas legales y resoluciones vigentes.",
    actions: ["view_resolutions", "search_legal"]
  },
  {
    id: "health",
    route: "/?view=health",
    description: "Centro de control de ingeniería: salud en vivo (API/BD/sesión), mapa del producto por capas, hallazgos con simulador de escenarios y roadmap de misiones.",
    actions: ["check_status", "view_map", "view_findings", "view_roadmap"]
  },
  {
    id: "settings",
    route: "/?view=settings",
    description: "Configuración general del sistema, empresa y preferencias de usuario.",
    actions: ["update_profile", "configure_ai"]
  },
  {
    id: "help",
    route: "/?view=help",
    description: "Centro de ayuda, documentación y tutoriales del sistema.",
    actions: ["search_docs"]
  },
  {
    id: "users",
    route: "/?view=users",
    description: "Gestión de usuarios, permisos y accesos al sistema.",
    actions: ["create_user", "edit_user", "reset_password"]
  },
  {
    id: "organizations",
    route: "/?view=organizations",
    description: "Administración de las empresas (organizaciones) que agrupan tiendas y usuarios.",
    actions: ["create_organization", "edit_organization", "view_organization_detail", "delete_organization"]
  },
  {
    id: "stores",
    route: "/?view=stores",
    description: "Administración de tiendas y almacenes de la empresa.",
    actions: ["create_store", "edit_store"]
  },
  {
    id: "reports",
    route: "/?view=reports",
    description: "Generación de reportes avanzados y analítica de datos.",
    actions: ["generate_custom_report"]
  },
  {
    id: "wiki",
    route: "/?view=wiki",
    description: "Wiki de contabilidad con términos, definiciones y conceptos del área financiera y tributaria.",
    actions: ["search_terms", "view_article", "bookmark_entry"]
  },
  {
    id: "audit",
    route: "/?view=audit",
    description: "Logs de auditoría y rastreo de acciones de usuarios en el sistema.",
    actions: ["view_audit_logs", "export_audit"]
  },
  {
    id: "cash",
    route: "/?view=cash",
    description: "Gestión de caja, cierres y arqueos de efectivo.",
    actions: ["close_cash", "view_closures"]
  },
  {
    id: "history",
    route: "/?view=history",
    description: "Historial de movimientos de inventario y trazabilidad de productos.",
    actions: ["view_stock_history"]
  },
  {
    id: "inventory_adjustments",
    route: "/?view=inventory_adjustments",
    description: "Ajustes manuales de inventario por merma, rotura o corrección.",
    actions: ["create_adjustment"]
  },
  {
    id: "physical_inventory",
    route: "/?view=physical_inventory",
    description: "Inventario físico por tienda y fecha de corte: hojas de conteo PDF (con existencias o modo ciego), conteo manual e importación Excel validada, conciliación de diferencias (faltantes/sobrantes) y generación de ajustes documentales autorizados.",
    actions: ["create_physical_inventory", "generate_count_sheet", "import_count_excel", "generate_adjustments"]
  },
  {
    id: "solicitud_materiales",
    route: "/?view=solicitud_materiales",
    description: "Solicitud de Materiales (Modelo SC-2-07 «Solicitud de Entrega», Res. 11/2007 MFP): flujo documental borrador → revisión → confirmación/anulación con datos obligatorios del modelo, listado en tarjetas o tabla y numeración consecutiva por tienda.",
    actions: ["create_request", "edit_draft", "submit_review", "confirm_request", "reopen_request", "void_request"]
  },
  {
    id: "vales_salida",
    route: "/?view=vales_salida",
    description: "Centro documental de Vales de Salida: listado (tarjetas/tabla), detalle documental con trazabilidad y movimientos, devolución (reversión) y flujo dedicado de creación propio del módulo (misma RPC que Vender).",
    actions: ["view_details", "reverse_vale"]
  },
  {
    // CP-NAV-FINANCE-REORGANIZATION-001 (2026-11-25): hub FINANZAS (renombre
    // del histórico 'caja', que permanece como alias de deep-link).
    id: "finanzas",
    route: "/?view=finanzas",
    description: "Central financiera de la tienda (OPERACIÓN): Servicios Recibidos, Cuentas por Cobrar, Cuentas por Pagar, Caja (turnos/arqueo) e Ingresos/Egresos.",
    actions: ["open_received_services", "open_accounts_receivable", "open_accounts_payable", "open_cash", "open_ingresos_egresos"]
  },
  {
    id: "caja",
    route: "/?view=caja",
    description: "Hub de Caja (alias histórico del hub FINANZAS): turnos/arqueo de la vista Caja y documentos de Ingresos/Egresos de efectivo.",
    actions: ["open_cash", "open_ingresos_egresos"]
  },
  {
    id: "ingresos_egresos",
    route: "/?view=ingresos_egresos",
    description: "Documentos Ingreso/Egreso de caja: registro de entradas y salidas físicas de efectivo (constitución, reposición y devolución del fondo de cambio, y otros autorizados) con KPIs de saldo y fondo, filtros, modo tarjetas/tabla, detalle con comprobante PDF y anulación con motivo obligatorio.",
    actions: ["create_cash_flow_document", "view_details", "print_comprobante", "annul_document", "filter_by_date"]
  },
  {
    id: "inventory_count",
    route: "/?view=inventory_count",
    description: "Realización de conteos físicos y auditoría de stock.",
    actions: ["start_count", "reconcile_count"]
  },
  {
    id: "labels",
    route: "/?view=labels",
    description: "Generación e impresión de etiquetas de producto con código de barras para exhibición. Hasta 4 por hoja carta.",
    actions: ["generate_labels", "print_labels"]
  },
  {
    id: "services-vs-sales",
    route: "/?view=services-vs-sales",
    description: "Análisis de Servicios vs. Ventas: proporción diaria de los servicios recibidos respecto a las ventas del mismo día (% sobre totales del período), con filtros por período/tipos, gráfica de evolución y exportación a PDF.",
    actions: ["view_daily_analysis", "filter_by_period", "filter_by_service_type", "export_pdf"]
  },
  {
    id: "news",
    route: "/?view=news",
    description: "Noticias y comunicados internos de la empresa.",
    actions: ["read_news"]
  },
  {
    id: "roles",
    route: "/?view=roles",
    description: "Gestión de roles y permisos del sistema.",
    actions: ["manage_permissions"]
  },
  {
    // MISIÓN CLASIFICADOR MAESTRO (FASE 3)
    id: "clientes-proveedores",
    route: "/?view=clientes-proveedores",
    description: "Clasificador Maestro de Clientes y Proveedores: registro único de terceros de la organización, compartido entre tiendas, con búsqueda, filtros, trazabilidad y estado.",
    actions: ["create_party", "edit_party", "deactivate_party", "search_parties", "view_traceability"]
  },
  {
    id: "rss_management",
    route: "/?view=rss_management",
    description: "Configuración de fuentes de noticias RSS externas.",
    actions: ["add_source"]
  }
];

export const getViewDetails = (viewId: string) => {
  return VIEW_REGISTRY.find(v => v.id === viewId);
};
