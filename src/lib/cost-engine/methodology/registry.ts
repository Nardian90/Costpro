/**
 * methodology/registry.ts — Metodología contable VERSIONADA de Fichas de Costo (MISIÓN 001, §9).
 *
 * Una metodología declara, con procedencia y vigencia verificables:
 *   • código, nombre, versión, fecha de vigencia, fuente normativa;
 *   • la estructura de filas oficiales (roles contables por fila);
 *   • tasas y coeficientes con su estado de validación;
 *   • reglas de certificación y de redondeo.
 *
 * REGLA DE INTEGRIDAD: una tasa con estado `pending_validation` NO permite
 * certificar la ficha como «normativamente verificada». El motor la conserva con
 * trazabilidad, pero la ficha queda marcada como «metodología pendiente de
 * validación».
 *
 * Fuentes comprobadas en esta misión (texto oficial descargado y leído):
 *   Resolución 148/2023 del Ministerio de Finanzas y Precios de Cuba,
 *   «Metodología para la elaboración de la ficha de costos y gastos de productos y
 *   servicios para la evaluación de precios y tarifas», Gaceta Oficial No. 64
 *   Ordinaria de 6 de julio de 2023 (GOC-2023-593-O64). En vigor a los quince días
 *   de su publicación (2023-07-21). Art. 9 (coeficiente de gastos indirectos),
 *   Anexo I (modelo de 16 filas), Anexo II (tasas máximas de utilidad).
 */

export type ValidationStatus = 'verified' | 'pending_validation' | 'superseded';

export interface NormativeSource {
  /** Tipo de fuente: disposición legal, norma contable, regla de negocio o configuración de plantilla. */
  kind: 'legal' | 'accounting-standard' | 'business-rule' | 'template-config';
  /** Referencia exacta (número, artículo, anexo) cuando existe. */
  reference: string;
  title: string;
  issuer?: string;
  /** Fecha de publicación en formato ISO. */
  publishedOn?: string;
  url?: string;
  /** Texto literal (o casi literal) que sustenta la regla. */
  excerpt?: string;
}

export interface MethodologyRate {
  key: string;
  label: string;
  /** Valor exacto como literal decimal (nunca binario). */
  value: string;
  unit: 'ratio' | 'percent';
  status: ValidationStatus;
  source: NormativeSource;
  note?: string;
}

export type RowRole = 'COST' | 'MARGIN' | 'TAX' | 'TOTAL' | 'INFO';

export interface MethodologyRule {
  key: string;
  label: string;
  /** Expresión estructural de la regla, referida a filas oficiales. */
  expression: string;
  status: ValidationStatus;
  source: NormativeSource;
}

export interface CostSheetMethodology {
  code: string;
  name: string;
  version: string;
  /** Fecha ISO de inicio de vigencia. */
  effectiveFrom: string;
  /** Claves de plantilla del sistema que aplican esta metodología. */
  templateKeys: string[];
  source: NormativeSource;
  /** Rol contable de cada fila oficial (por ID de fila). Las filas no listadas son COST por defecto. */
  rowRoles: Record<string, RowRole>;
  /** Filas que son subtotales (no se suman como componentes). */
  subtotalRows: string[];
  /** Filas derivadas por unidad (informativas; no forman parte del total). */
  unitRows: string[];
  rates: Record<string, MethodologyRate>;
  rules: MethodologyRule[];
  rounding: { mode: 'HALF_UP'; lineScale: number; description: string };
  /** Tratamiento de referencias a filas inexistentes. */
  missingReferencePolicy: 'warning' | 'error';
  changelog: Array<{ version: string; date: string; change: string }>;
}

const RES_148: NormativeSource = {
  kind: 'legal',
  reference: 'Resolución 148/2023 MFP — GOC-2023-593-O64',
  title: 'Metodología para la elaboración de la ficha de costos y gastos de productos y servicios para la evaluación de precios y tarifas',
  issuer: 'Ministerio de Finanzas y Precios (República de Cuba)',
  publishedOn: '2023-07-06',
  url: 'https://www.mfp.gob.cu/ficheros/publicaciones/P-GOC[96-2023].pdf',
  excerpt: 'Gaceta Oficial No. 64 Ordinaria de 6 de julio de 2023. En vigor a los quince días posteriores a su publicación.',
};

const TAX_LEGISLATION: NormativeSource = {
  kind: 'legal',
  reference: 'Legislación tributaria vigente (remisión del Anexo I, Fila 10, de la Res. 148/2023)',
  title: 'Tipos impositivos de la Contribución a la Seguridad Social y del Impuesto sobre la Utilización de la Fuerza de Trabajo',
  issuer: 'Ministerio de Finanzas y Precios (República de Cuba)',
  excerpt: 'Fila 10: «… cuya base imponible es la suma del salario directo e indirecto, a la cual se le aplica el tipo impositivo aprobado para cada tributo, de acuerdo con la legislación tributaria.»',
};

const MTSS_LEGISLATION: NormativeSource = {
  kind: 'legal',
  reference: 'Remisión del Anexo I, Fila 2, de la Res. 148/2023 al MTSS',
  title: 'Vacaciones: «se entiende como tal lo que se establece legalmente por el Ministerio de Trabajo y Seguridad Social»',
  issuer: 'Ministerio de Trabajo y Seguridad Social (República de Cuba)',
};

const TEMPLATE_CONFIG: NormativeSource = {
  kind: 'template-config',
  reference: 'Plantilla de sistema «costpro-reinicio»',
  title: 'Configuración de la plantilla estándar (no verificada contra disposición legal en esta misión)',
};

/**
 * FC-RES148-2023 — Metodología de la Resolución 148/2023 (modelo de 16 filas).
 *
 * Roles: se derivan del Anexo I. Las filas 1–4 y 6–10 son componentes de costo;
 * 5 y 11 son subtotales; 12 es el total de costos y gastos; 13 es utilidad
 * (margen); 14 es el precio o tarifa (subtotal); 15 y 16 son informativas.
 * La plantilla estándar de ADNegocio añade 13.2 (precio antes de impuesto),
 * 13.3 (impuesto s/ventas) y 14.1 (precio final), que NO forman parte del modelo
 * oficial; se tipifican aquí como extensión de plantilla.
 */
export const FC_RES148_2023: CostSheetMethodology = {
  code: 'FC-RES148-2023',
  name: 'Ficha de costos y gastos — Resolución 148/2023 (MFP, Cuba)',
  version: '1.0.0',
  effectiveFrom: '2023-07-21',
  templateKeys: ['costpro-reinicio', 'sys-reinicio', 'costpro-ejemplo', 'sys-ejemplo'],
  source: RES_148,
  rowRoles: {
    '13': 'MARGIN', '13.1': 'MARGIN',
    '13.3': 'TAX',
    '5': 'TOTAL', '5.1': 'TOTAL',
    '11': 'TOTAL', '11.1': 'TOTAL',
    '12': 'TOTAL', '12.1': 'TOTAL',
    '13.2': 'TOTAL',
    '14': 'TOTAL', '14.1': 'TOTAL',
    '15': 'INFO', '15.1': 'INFO',
    '16': 'INFO', '16.1': 'INFO',
  },
  subtotalRows: ['1', '2', '3', '4', '5', '6', '7', '8', '10', '11', '12', '13.2', '14'],
  unitRows: ['15', '15.1', '16', '16.1'],
  rates: {
    // ── Verificadas en el texto oficial ─────────────────────────────────────
    CIF_MAX_PRODUCTION: {
      key: 'CIF_MAX_PRODUCTION', label: 'Coeficiente máximo de gastos indirectos — producción', value: '1.5', unit: 'ratio',
      status: 'verified',
      source: { ...RES_148, reference: 'Res. 148/2023, Art. 9', excerpt: '«Coeficiente Máximo de Gastos Indirectos de hasta 1,5 veces en las actividades de producción … aplicado sobre el gasto de salario directo»' },
    },
    CIF_MAX_SERVICES: {
      key: 'CIF_MAX_SERVICES', label: 'Coeficiente máximo de gastos indirectos — servicios', value: '1.0', unit: 'ratio',
      status: 'verified',
      source: { ...RES_148, reference: 'Res. 148/2023, Art. 9', excerpt: '«… y hasta de 1,0 veces en las actividades de servicios»' },
    },
    UTILIDAD_MAX_PRODUCCION: {
      key: 'UTILIDAD_MAX_PRODUCCION', label: 'Tasa máxima de utilidad — producción de bienes', value: '25', unit: 'percent',
      status: 'verified',
      source: { ...RES_148, reference: 'Res. 148/2023, Anexo II', excerpt: '«Actividad de producción de bienes, excepto agropecuarios, alta tecnología, informática, la ciencia e investigación: 25»' },
    },
    UTILIDAD_MAX_AGROPECUARIA: {
      key: 'UTILIDAD_MAX_AGROPECUARIA', label: 'Tasa máxima de utilidad — producción agropecuaria', value: '30', unit: 'percent',
      status: 'verified',
      source: { ...RES_148, reference: 'Res. 148/2023, Anexo II', excerpt: '«Actividad de producción agropecuaria …: 30. Excepcionalmente cuando se autorice, previa consulta al MFP, hasta el 40 %.»' },
    },
    UTILIDAD_MAX_SERVICIOS: {
      key: 'UTILIDAD_MAX_SERVICIOS', label: 'Tasa máxima de utilidad — servicios y comercialización', value: '15', unit: 'percent',
      status: 'verified',
      source: { ...RES_148, reference: 'Res. 148/2023, Anexo II', excerpt: '«Actividades de servicios y de comercialización …: 15»' },
    },
    UTILIDAD_MAX_ALTA_TECNOLOGIA: {
      key: 'UTILIDAD_MAX_ALTA_TECNOLOGIA', label: 'Tasa máxima de utilidad — alta tecnología, informática, ciencia e investigación', value: '30', unit: 'percent',
      status: 'verified',
      source: { ...RES_148, reference: 'Res. 148/2023, Anexo II', excerpt: '«Para empresas de alta tecnología, actividades de informática, la ciencia e investigación: 30»' },
    },
    // ── Pendientes de validación (la Res. 148 remite a otra legislación) ─────
    SEGURIDAD_SOCIAL: {
      key: 'SEGURIDAD_SOCIAL', label: 'Contribución a la Seguridad Social (tipo)', value: '14', unit: 'percent',
      status: 'pending_validation', source: TAX_LEGISLATION,
      note: 'La base imponible (salario directo + indirecto) SÍ está verificada en la Res. 148/2023 (Fila 10). El tipo del 14 % proviene de la plantilla; no se verificó contra la legislación tributaria vigente.',
    },
    IMPUESTO_FUERZA_TRABAJO: {
      key: 'IMPUESTO_FUERZA_TRABAJO', label: 'Impuesto sobre la Utilización de la Fuerza de Trabajo (tipo)', value: '5', unit: 'percent',
      status: 'pending_validation', source: TAX_LEGISLATION,
      note: 'Base verificada (Fila 10). El tipo del 5 % proviene de la plantilla; no se verificó contra la legislación tributaria vigente.',
    },
    VACACIONES: {
      key: 'VACACIONES', label: 'Vacaciones sobre salarios', value: '0.090909', unit: 'ratio',
      status: 'pending_validation', source: MTSS_LEGISLATION,
      note: 'Valor histórico 1/11 ≈ 9,09 %. La Res. 148/2023 remite al MTSS; no se verificó la disposición concreta.',
    },
    IMPUESTO_VENTAS: {
      key: 'IMPUESTO_VENTAS', label: 'Impuesto s/ventas y servicios incluido en el precio (13.2 / 0.9 × 0.1)', value: '10', unit: 'percent',
      status: 'pending_validation', source: { ...TEMPLATE_CONFIG, reference: 'Plantilla estándar, fila 13.3' },
      note: 'La fila 13.3 y la fórmula /0,9×0,1 no existen en el modelo oficial de la Res. 148/2023; son una extensión de la plantilla. El tipo impositivo no se verificó.',
    },
  },
  rules: [
    { key: 'F05_COSTO_TOTAL', label: 'Fila 5 = 1 + 2 + 3 + 4', expression: "5 = ref('1') + ref('2') + ref('3') + ref('4')", status: 'verified', source: { ...RES_148, reference: 'Res. 148/2023, Anexo I', excerpt: '«COSTO TOTAL (1+2+3+4) — 5»' } },
    { key: 'F11_TOTAL_GASTOS', label: 'Fila 11 = 6 + 7 + 8 + 9 + 10', expression: "11 = ref('6') + ref('7') + ref('8') + ref('9') + ref('10')", status: 'verified', source: { ...RES_148, reference: 'Res. 148/2023, Anexo I', excerpt: '«TOTAL DE GASTOS (suma de las filas 6, 7, 8, 9 y 10) — 11»' } },
    { key: 'F12_TOTAL_COSTOS_GASTOS', label: 'Fila 12 = 5 + 11', expression: "12 = ref('5') + ref('11')", status: 'verified', source: { ...RES_148, reference: 'Res. 148/2023, Anexo I', excerpt: '«TOTAL DE COSTOS Y GASTOS (5+11) — 12»' } },
    { key: 'F14_PRECIO', label: 'Fila 14 = 12 + 13', expression: "14 = ref('12') + ref('13')", status: 'verified', source: { ...RES_148, reference: 'Res. 148/2023, Anexo I', nota: '', excerpt: '«Fila 14: … adicionar al total de costos y gastos, el importe de utilidad que proceda (Fila 12+13)»' } as NormativeSource },
    { key: 'F10_BASE_TRIBUTARIA', label: 'Base de Fila 10 = salario directo + indirecto', expression: "base(10) = ref('2') + salarios indirectos (4.1, 6.1, 7.1)", status: 'verified', source: { ...RES_148, reference: 'Res. 148/2023, Anexo I, Fila 10', excerpt: '«… cuya base imponible es la suma del salario directo e indirecto …»' } },
  ],
  rounding: {
    mode: 'HALF_UP',
    lineScale: 2,
    description: 'Cada fila se redondea a 2 decimales (HALF_UP) al calcularse; los totales suman filas ya redondeadas. Modo histórico de la implementación, ahora declarado.',
  },
  missingReferencePolicy: 'warning',
  changelog: [
    { version: '1.0.0', date: '2026-12-29', change: 'Registro inicial (MISIÓN 001). Verificación contra el texto oficial de la Res. 148/2023 (GOC-2023-593-O64). Sustituye la regla cableada «utilidad ≤ 30 % del costo» por las tasas máximas del Anexo II (25/30/15 % según actividad) y los coeficientes del Art. 9. Los tipos 14 %, 5 %, 9,09 % y 10 % quedan como pending_validation.' },
  ],
};

/** Metodología por defecto cuando la ficha no declara una explícita. */
export const DEFAULT_METHODOLOGY = FC_RES148_2023;

const REGISTRY: Record<string, CostSheetMethodology> = {
  [FC_RES148_2023.code]: FC_RES148_2023,
};

/** Devuelve una metodología registrada por código (y versión opcional). */
export function getMethodology(code?: string | null, _version?: string | null): CostSheetMethodology | null {
  if (!code) return null;
  return REGISTRY[code] ?? null;
}

/** Resuelve la metodología aplicable a una plantilla por su clave. */
export function resolveMethodologyForTemplate(templateKey?: string | null): CostSheetMethodology {
  if (templateKey) {
    const found = Object.values(REGISTRY).find((m) => m.templateKeys.includes(templateKey));
    if (found) return found;
  }
  return DEFAULT_METHODOLOGY;
}

export function rowRoleFor(methodology: CostSheetMethodology, rowId: string): RowRole {
  return methodology.rowRoles[rowId] ?? 'COST';
}

/** ¿Todas las tasas y reglas usadas por la certificación están verificadas? */
export function methodologyValidationStatus(m: CostSheetMethodology): {
  status: ValidationStatus;
  pending: string[];
} {
  const pending = Object.values(m.rates)
    .filter((r) => r.status === 'pending_validation')
    .map((r) => r.key);
  return { status: pending.length === 0 ? 'verified' : 'pending_validation', pending };
}

/** Tasa como Decimal (literal exacto). */
export function rateValue(m: CostSheetMethodology, key: string): string | null {
  return m.rates[key]?.value ?? null;
}

/** Utilidad máxima según modalidad (Anexo II). */
export function utilityLimitForModalidad(m: CostSheetMethodology, modalidad: string | undefined | null): { key: string; percent: string } | null {
  const norm = String(modalidad ?? '').toLowerCase();
  if (norm.includes('agro')) return { key: 'UTILIDAD_MAX_AGROPECUARIA', percent: rateValue(m, 'UTILIDAD_MAX_AGROPECUARIA')! };
  if (norm.includes('tecnolog') || norm.includes('inform')) return { key: 'UTILIDAD_MAX_ALTA_TECNOLOGIA', percent: rateValue(m, 'UTILIDAD_MAX_ALTA_TECNOLOGIA')! };
  if (norm.includes('servic') || norm.includes('comerc') || norm.includes('venta')) return { key: 'UTILIDAD_MAX_SERVICIOS', percent: rateValue(m, 'UTILIDAD_MAX_SERVICIOS')! };
  if (norm.includes('produc') || norm.includes('industr') || norm.includes('fabr')) return { key: 'UTILIDAD_MAX_PRODUCCION', percent: rateValue(m, 'UTILIDAD_MAX_PRODUCCION')! };
  return null;
}

/** Base de la utilidad según Anexo II: 2+3+4 para producción/servicios; total (12) para agropecuaria y alta tecnología. */
export function utilityBaseUsesTotal(key: string): boolean {
  return key === 'UTILIDAD_MAX_AGROPECUARIA' || key === 'UTILIDAD_MAX_ALTA_TECNOLOGIA';
}
