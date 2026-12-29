/**
 * validations.ts — Reglas de salud y certificación de una ficha calculada (MISIÓN 001 §9).
 *
 * Cambios frente a la versión anterior:
 *  • Las tasas ya NO viven cableadas aquí: se leen del registro de metodología
 *    versionado (`methodology/registry.ts`), con procedencia y vigencia.
 *  • La utilidad se comprueba contra el Anexo II de la Res. 148/2023 (tasa máxima
 *    por actividad, sobre la base que la propia norma define), en lugar de la
 *    regla «≤ 30 % del costo» que no correspondía a ninguna fuente.
 *  • Los tipos 14 %, 5 %, 9,09 % y 10 % están marcados `pending_validation` en el
 *    registro: se comprueba la coherencia de la ficha con la PLANTILLA, pero el
 *    resultado se etiqueta como «pendiente de validación normativa», nunca como
 *    certificado.
 *  • Si las filas oficiales no existen, la regla es «no evaluable», no «validada».
 */
import Decimal from 'decimal.js';
import { CostSheetData, CostSheetRow, CostSheetAnnex, CalculatedRowValue, CostSheetHeader } from '@/types/cost-sheet';
import { DEFAULT_METHODOLOGY, methodologyValidationStatus, utilityLimitForModalidad, utilityBaseUsesTotal, type CostSheetMethodology } from './methodology/registry';

/** Umbral de materialidad para integridad estructural (padre vs. suma de hijos). */
const MATERIALITY_THRESHOLD = 0.001;
/** Umbral de materialidad para reglas de certificación (importe absoluto). */
const CERT_MATERIALITY_THRESHOLD = 0.05;

export interface ValidationResult {
    type: 'SUCCESS' | 'WARNING' | 'CRITICAL' | 'NOT_APPLICABLE';
    category: string;
    title: string;
    message: string;
    rowId?: string;
    value?: number;
    /** Regla del registro que originó el resultado (trazabilidad). */
    ruleKey?: string;
    source?: string;
}

export interface HealthSummary {
    validations: ValidationResult[];
    healthPercent: number;
    passedCount: number;
    totalCount: number;
    /** Las tasas usadas por la certificación están verificadas documentalmente. */
    normativelyVerified: boolean;
}

const dec = (v: unknown): Decimal => new Decimal(Number.isFinite(Number(v)) ? String(v) : '0');
const money = (d: Decimal): string => d.toDecimalPlaces(2).toFixed(2);

const val = (cv: Record<string, CalculatedRowValue>, id: string): Decimal | null => {
    const r = cv[id];
    if (!r || r.error) return null;
    const n = Number(r.total);
    return Number.isFinite(n) ? dec(r.total) : null;
};

export const calculateCostSheetHealth = (
    data: CostSheetData,
    calculatedValues: Record<string, CalculatedRowValue>,
    calculatedHeader: CostSheetHeader,
    methodology: CostSheetMethodology = DEFAULT_METHODOLOGY,
): HealthSummary => {
    const results: ValidationResult[] = [];
    if (!data || !calculatedValues) {
        return { validations: [], healthPercent: 0, passedCount: 0, totalCount: 0, normativelyVerified: false };
    }
    const mv = methodologyValidationStatus(methodology);
    const pendingNote = mv.status === 'verified' ? '' : ' Tasas pendientes de validación normativa: ' + mv.pending.join(', ') + '.';
    const source = `${methodology.code} v${methodology.version}`;

    // 1. Integridad estructural: padre = suma de hijos
    const checkRowIntegrity = (rows: CostSheetRow[]): void => {
        rows.forEach(row => {
            if (row.children && row.children.length > 0) {
                const parent = val(calculatedValues, row.id);
                const childVals = row.children.map(c => val(calculatedValues, c.id));
                if (parent === null || childVals.some(c => c === null)) {
                    results.push({ type: 'NOT_APPLICABLE', category: 'Integridad Estructural', title: `Sin verificar: ${row.label}`, message: `No se puede comprobar la integridad de «${row.label}» porque alguna fila implicada no pudo calcularse.`, rowId: row.id });
                } else {
                    const childrenSum = childVals.reduce<Decimal>((acc, c) => acc.plus(c as Decimal), new Decimal(0));
                    const diff = childrenSum.minus(parent).abs();
                    if (diff.gt(MATERIALITY_THRESHOLD)) {
                        results.push({ type: 'CRITICAL', category: 'Integridad Estructural', title: `Desfase en ${row.label}`, message: `La suma de los hijos (${money(childrenSum)}) no coincide con el total del padre (${money(parent)}). Diferencia: ${money(diff)}.`, rowId: row.id });
                    } else {
                        results.push({ type: 'SUCCESS', category: 'Integridad Estructural', title: `Integridad OK: ${row.label}`, message: `La suma de los hijos coincide con el total del padre (${money(parent)}).`, rowId: row.id });
                    }
                }
                checkRowIntegrity(row.children);
            }
        });
    };
    (data.sections || []).forEach((s) => checkRowIntegrity(s?.rows || []));

    // 2. Utilidad máxima (Anexo II de la Res. 148/2023): tasa por actividad sobre la base que define la norma.
    const utilidad = val(calculatedValues, '13.1') ?? val(calculatedValues, '13');
    const total = val(calculatedValues, '12.1') ?? val(calculatedValues, '12');
    const limit = utilityLimitForModalidad(methodology, `${calculatedHeader?.destination || ''} ${calculatedHeader?.destino || ''} ${calculatedHeader?.type || ''}`);
    if (utilidad === null || total === null || limit === null) {
        results.push({ type: 'NOT_APPLICABLE', category: 'Rentabilidad', title: 'Utilidad no evaluable', message: limit === null ? 'No se indicó la actividad (producción, servicios, agropecuaria…) para aplicar la tasa máxima de utilidad del Anexo II.' : 'Las filas de utilidad (13/13.1) o total (12/12.1) no existen o no pudieron calcularse.', source });
    } else {
        const baseParts = utilityBaseUsesTotal(limit.key)
            ? [total]
            : [val(calculatedValues, '2'), val(calculatedValues, '3'), val(calculatedValues, '4')];
        const base = baseParts.every((b): b is Decimal => b !== null)
            ? (baseParts as Decimal[]).reduce((acc, b) => acc.plus(b), new Decimal(0))
            : null;
        if (base === null) {
            results.push({ type: 'NOT_APPLICABLE', category: 'Rentabilidad', title: 'Utilidad no evaluable', message: 'Faltan las filas 2, 3 o 4 para aplicar la base de la tasa máxima de utilidad.', source });
        } else if (base.gt(0)) {
            const rate = utilidad.div(base).times(100);
            const max = dec(limit.percent);
            const ok = rate.lte(max);
            results.push({
                type: ok ? 'SUCCESS' : 'WARNING', category: 'Rentabilidad', ruleKey: limit.key, value: rate.toNumber(), source,
                title: ok ? 'Utilidad dentro del límite' : 'Utilidad por encima del máximo',
                message: `La utilidad (${money(utilidad)}) representa ${rate.toDecimalPlaces(2).toFixed(2)} % de su base (${money(base)}); el máximo para esta actividad es ${max.toFixed(0)} %.${pendingNote}`,
            });
        }
    }

    // 3. Coeficiente de gastos indirectos (Art. 9): (4 + 6 + 7) / salario directo (fila 2)
    const g4 = val(calculatedValues, '4'); const g6 = val(calculatedValues, '6'); const g7 = val(calculatedValues, '7'); const s2 = val(calculatedValues, '2');
    if (s2 !== null && s2.gt(0) && g4 !== null && g6 !== null && g7 !== null) {
        const coef = g4.plus(g6).plus(g7).div(s2);
        const destination = String(calculatedHeader?.destination || calculatedHeader?.destino || '').toLowerCase();
        const services = destination.includes('servic') || destination.includes('servicio');
        const max = dec(methodology.rates[services ? 'CIF_MAX_SERVICES' : 'CIF_MAX_PRODUCTION'].value);
        const rateKey = services ? 'CIF_MAX_SERVICES' : 'CIF_MAX_PRODUCTION';
        const ok = coef.lte(max);
        results.push({
            type: ok ? 'SUCCESS' : 'WARNING', category: 'Gastos Indirectos', value: coef.toNumber(), ruleKey: rateKey, source: `${methodology.rates[rateKey].source.reference}`,
            title: ok ? 'Coeficiente de Gastos Indirectos dentro del límite' : 'Coeficiente de Gastos Indirectos elevado',
            message: `El coeficiente (filas 4 + 6 + 7 sobre salario directo) es ${coef.toDecimalPlaces(2).toFixed(2)}; el máximo es ${max.toFixed(2)} para ${services ? 'servicios' : 'producción'} (Res. 148/2023, Art. 9).`,
        });
    }

    // 4. Negatividad
    Object.entries(calculatedValues).forEach(([id, v]) => {
        if (!v.error && Number.isFinite(Number(v.total)) && Number(v.total) < 0) {
            results.push({ type: 'CRITICAL', category: 'Integridad Matemática', title: 'Valor Negativo Detectado', message: `El concepto con ID ${id} tiene un valor negativo (${money(dec(v.total))}), lo cual es inconsistente para una ficha de costo.`, rowId: id });
        }
    });

    // 5. Cantidad
    const quantity = Number(calculatedHeader?.quantity || 0);
    if (!Number.isFinite(quantity) || quantity === 0) {
        if (total !== null && total.gt(0)) {
            results.push({ type: 'WARNING', category: 'Consistencia de Datos', title: 'Cantidad es Cero', message: 'La cantidad a producir es 0, pero se han detectado costos asociados. Esto afectará el costo unitario.' });
        }
    }

    // 6. Anexos referenciados
    const checkAnnexRefs = (rows: CostSheetRow[]): void => {
        rows.forEach(row => {
            const formula = `${row.formula || ''} ${row.totalFormula || ''}`;
            const ids = Array.from(formula.matchAll(/Anexo\s*['"]?([IVXLC]+)/gi)).map(m => m[1]);
            ids.forEach((id) => {
                if (!(data.annexes || []).find((a: CostSheetAnnex) => a.id === id)) {
                    results.push({ type: 'CRITICAL', category: 'Integridad Matemática', title: 'Referencia a Anexo Inexistente', message: `La fórmula de '${row.label}' referencia al Anexo '${id}', que no existe en esta ficha.`, rowId: row.id });
                }
            });
            if (row.children) checkAnnexRefs(row.children);
        });
    };
    (data.sections || []).forEach((s) => checkAnnexRefs(s?.rows || []));

    // 7. Estructura de la metodología (modelo oficial) — solo si las filas existen.
    const checkStructure = (): ValidationResult[] => {
        const out: ValidationResult[] = [];
        const category = 'Estructura de la metodología';
        const v21 = val(calculatedValues, '2.1');
        const v101 = val(calculatedValues, '10.1');
        const v102 = val(calculatedValues, '10.2');
        if (v21 !== null && v101 !== null) {
            const expected = v21.times(dec(methodology.rates.SEGURIDAD_SOCIAL.value).div(100)).toDecimalPlaces(2);
            if (v101.minus(expected).abs().gt(CERT_MATERIALITY_THRESHOLD)) {
                out.push({ type: 'WARNING', category, ruleKey: 'SEGURIDAD_SOCIAL', source: methodology.rates.SEGURIDAD_SOCIAL.source.reference, title: `Tasa ${methodology.rates.SEGURIDAD_SOCIAL.value} % sobre salarios directos`, message: `La fila 10.1 (${money(v101)}) no coincide con el ${methodology.rates.SEGURIDAD_SOCIAL.value} % de los salarios directos (${money(expected)}).${pendingNote}`, rowId: '10.1' });
            }
        }
        if (v21 !== null && v102 !== null) {
            const expected = v21.times(dec(methodology.rates.IMPUESTO_FUERZA_TRABAJO.value).div(100)).toDecimalPlaces(2);
            if (v102.minus(expected).abs().gt(CERT_MATERIALITY_THRESHOLD)) {
                out.push({ type: 'WARNING', category, ruleKey: 'IMPUESTO_FUERZA_TRABAJO', source: methodology.rates.IMPUESTO_FUERZA_TRABAJO.source.reference, title: `Tasa ${methodology.rates.IMPUESTO_FUERZA_TRABAJO.value} % sobre salarios directos`, message: `La fila 10.2 (${money(v102)}) no coincide con el ${methodology.rates.IMPUESTO_FUERZA_TRABAJO.value} % de los salarios directos (${money(expected)}).${pendingNote}`, rowId: '10.2' });
            }
        }
        const structural: Array<[string, string, string[]]> = [
            ['F05_COSTO_TOTAL', '5', ['1', '2', '3', '4']],
            ['F11_TOTAL_GASTOS', '11', ['6', '7', '8', '9', '10']],
            ['F12_TOTAL_COSTOS_GASTOS', '12.1', ['5', '11']],
        ];
        for (const [key, totalId, parts] of structural) {
            const rule = methodology.rules.find(r => r.key === key);
            const t = val(calculatedValues, totalId);
            const ps = parts.map(p => val(calculatedValues, p));
            if (!rule || t === null || ps.some(p => p === null)) continue;
            const expected = (ps as Decimal[]).reduce((acc, p) => acc.plus(p), new Decimal(0));
            if (t.minus(expected).abs().gt(CERT_MATERIALITY_THRESHOLD)) {
                out.push({ type: 'WARNING', category, ruleKey: key, source: rule.source.reference, title: `No conforme: ${rule.label}`, message: `La fila ${totalId} (${money(t)}) no coincide con ${rule.label} (${money(expected)}).`, rowId: totalId });
            }
        }
        return out;
    };
    const structure = checkStructure();
    if (structure.length > 0) {
        results.push(...structure);
    } else {
        const anyStandardRow = ['5', '11', '12.1', '10.1'].some(id => calculatedValues[id]);
        results.push({
            type: anyStandardRow ? (mv.status === 'verified' ? 'SUCCESS' : 'WARNING') : 'NOT_APPLICABLE',
            category: 'Estructura de la metodología',
            title: anyStandardRow ? (mv.status === 'verified' ? 'Estructura verificada' : 'Estructura coherente — metodología pendiente de validación') : 'Estructura no evaluable',
            message: anyStandardRow
                ? `Las filas comprobadas coinciden con ${source}.${pendingNote}`
                : 'Esta ficha no contiene las filas del modelo oficial; no se puede evaluar su conformidad estructural.',
            source,
        });
    }

    const passedCount = results.filter(v => v.type === 'SUCCESS').length;
    const evaluable = results.filter(v => v.type !== 'NOT_APPLICABLE');
    const healthPercent = evaluable.length > 0 ? (passedCount / evaluable.length) * 100 : 0;

    return { validations: results, healthPercent, passedCount, totalCount: results.length, normativelyVerified: mv.status === 'verified' && results.every(v => v.type !== 'CRITICAL') };
};

export { MATERIALITY_THRESHOLD, CERT_MATERIALITY_THRESHOLD };
