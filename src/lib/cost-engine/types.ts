import Decimal from 'decimal.js';

export type FormaCalculo = 'FIJO'|'IMPORTAR_ANEXO'|'PRORRATEO'|'COEFICIENTE'|'FORMULA'|'ANEXO';
export type BaseRef = { type: 'ANEXO'; anexoId: string } | { type: 'FILA'; classification: string };
export type RowSemanticType = 'COST' | 'MARGIN' | 'TAX' | 'TOTAL' | 'INFO';

export interface AuditEntry {
  ts: string;
  actor: string;
  note: string;
  type: 'INFO' | 'WARNING' | 'ERROR' | 'RULE_APPLIED' | 'CYCLE_DETECTED';
  rowId?: string;
  prev?: string; // Stored as string to preserve precision in audit
  now?: string;
}

export interface CalculationRule {
  id: string;
  name: string;
  description: string;
  version: string; // Semantic versioning for rules
  targetClassification?: string; // Apply to rows with this classification prefix/match
  targetType?: RowSemanticType; // Apply to rows of this semantic type
  condition?: string; // Expression to check if rule applies
  formulaOverride?: string; // Override formula or calculation method logic
  priority: number;
  enabled: boolean;
}

export interface CostRow {
  id: string;                       // uuid
  parentId?: string | null;
  classification: string;           // ej "1","1.1","3.2"
  type: RowSemanticType;            // Semantic classification
  label: string;
  um?: string | null;
  valorHistorico?: number | string | null;   // input del usuario (acepta 0.01)
  vhFormula?: string | null;        // expresión para Valor Histórico
  formaCalculo: FormaCalculo;
  baseCalculo?: BaseRef | null;
  coeficiente?: number | string | null;      // decimal (ej 0.2)
  formula?: string | null;          // expresión segura para FORMULA
  totalFormula?: string | null;     // UI total formula override
  fuente?: string;                  // texto explicativo
  metadata?: Record<string, unknown>;   // audit rules, base legal, etc
}

/** Error de cálculo de una fila: el total NO se pudo calcular (no es cero). */
export interface RowCalculationError {
  code: IssueCode;
  message: string;
  reference?: string;
}

export interface CalculatedRow extends CostRow {
  total: number;
  /** Importe exacto (literal decimal) cuando el cálculo fue correcto. */
  exactTotal?: string;
  calculatedVH: number;
  baseTotal?: number;
  baseHist?: number;
  audit: AuditEntry[];
  /** Presente solo si la fila no pudo calcularse. */
  error?: RowCalculationError | null;
  nonConverged?: boolean;
}

export interface AnexoRow {
  classification: string;
  importe: number | string;
  description?: string;
  um?: string;
  label?: string;
  no?: number;
  norm?: number;
  consumption_norm?: number;
  price?: number;
  price_unit?: number;
  total?: number;
  amount?: number;
  time_norm?: number;
  hourly_rate?: number;
  worker_count?: number;
  quantity?: number;
  qty?: number;
  cantidad?: number;
  rate?: number;
  value?: number;
  cost?: number;
  costo_unitario?: number;
  precio?: number;
  depreciation_cost?: number;
  [key: string]: string | number | boolean | null | undefined; // Allow dynamic annex columns
}
export interface Anexo { id: string; name?: string; rows: AnexoRow[]; }

export interface FichaMeta {
  id: string;
  name: string;
  currency: string;
  decimals: number;
  quantity?: number | string;
  createdAt?: string;
  version?: string;
  category?: string;
  type?: string;
  unit?: string;
  date?: string;
  code?: string;
  /** Metodología contable aplicada (código del registro; ver methodology/registry.ts). */
  methodology?: string;
  methodologyVersion?: string;
  /** Clave de plantilla de origen, para resolver la metodología cuando no se declara. */
  templateKey?: string;
  settings?: {
    maxIter?: number;
    damping?: number;
    allowFormulas?: boolean; // FORMULA restricted by default
    autoSave?: boolean;
    maxAuditEntries?: number; // ISO 19011 §6.3 — audit trail retention (default: 100, Infinity for unlimited)
  };
  [key: string]: unknown;
}

export interface FichaJSON {
  meta: FichaMeta;
  rows: CostRow[];
  anexos: Anexo[];
  rules?: CalculationRule[];
}

export type IssueSeverity = 'CRITICAL' | 'WARNING' | 'INFO';

export type IssueCode =
  | 'CYCLE' | 'MISSING_REF' | 'SEMANTIC_DISCREPANCY' | 'INVALID_FORMULA' | 'HARD_RULE_VIOLATION'
  | 'TRIVIAL_FORMULA' | 'HIERARCHY' | 'EXTERNAL_LINK' | 'RESERVED_NAME' | 'DUPLICATE_ID'
  | 'FORMULA_ERROR' | 'DIVISION_BY_ZERO' | 'UNDEFINED_SYMBOL' | 'NON_NUMERIC_INPUT' | 'NON_CONVERGENCE'
  | 'MISSING_ANNEX' | 'MISSING_ANNEX_MATCH' | 'ANNEX_NON_NUMERIC' | 'MISSING_BASE' | 'AMBIGUOUS_REF'
  | 'DEPENDENCY_ERROR' | 'STRUCTURE_RULE' | 'FORMULAS_DISABLED' | 'POSITIONAL_REF';

/** Resultado estructurado de un problema detectado por el motor. */
export interface CalculationIssue {
  code: IssueCode;
  severity: IssueSeverity;
  message: string;
  rowId?: string;
  sectionId?: string;
  formula?: string;
  reference?: string;
  anexoId?: string;
  action?: string;
}

export interface ValidationError {
  rowId: string;
  message: string;
  type: 'CRITICAL' | 'WARNING' | 'INFO';
  code: IssueCode;
}

export type CalculationStatus = 'VALID' | 'VALID_WITH_WARNINGS' | 'INVALID' | 'NON_CONVERGED';

export interface Certification {
  /** La ficha puede certificarse: sin errores bloqueantes ni advertencias que impidan certificar. */
  certifiable: boolean;
  /** Todas las reglas y tasas de la metodología aplicada están verificadas documentalmente. */
  normativelyVerified: boolean;
  methodology: { code: string; version: string; validationStatus: string };
  reasons: string[];
}

export interface CalculationResult {
  fichaId: string;
  fichaName?: string;
  metadata?: Record<string, unknown>;
  rows: CalculatedRow[];
  anexos: Anexo[];
  audits: AuditEntry[];
  validationErrors?: string[];
  deepValidationErrors?: ValidationError[];
  summary: {
    totalCost: number;
    totalMargin: number;
    totalTax: number;
    grandTotal: number;
  };
  /** Importes exactos del resumen (literales decimales). */
  summaryExact?: { totalCost: string; totalMargin: string; totalTax: string; grandTotal: string };
  elapsedMs: number;
  /** Estado global del cálculo (MISIÓN 001). */
  status: CalculationStatus;
  issues: CalculationIssue[];
  converged: boolean;
  iterations: number;
  nonConvergedRows: string[];
  engineVersion: string;
  certification: Certification;
  /** Huella determinista de los resultados (reproducibilidad). */
  resultHash: string;
}
