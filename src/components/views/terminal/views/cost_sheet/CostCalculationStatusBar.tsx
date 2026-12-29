/**
 * CostCalculationStatusBar — Estado real del cálculo, siempre visible (MISIÓN 001 §12).
 *
 * Distingue: cálculo válido · con advertencias · con errores bloqueantes · no
 * convergido · pendiente. Muestra también si la metodología tiene tasas pendientes
 * de validación normativa, para que «válido» no se confunda con «certificado».
 * Los mensajes son comprensibles e indican la fila y la acción correctiva.
 */
import React from 'react';
import { AlertTriangle, CheckCircle2, XCircle, RefreshCw, ShieldAlert } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import type { CalculationIssue, CalculationStatus, Certification } from '@/lib/cost-engine/types';

interface Props {
  status: CalculationStatus | 'PENDING';
  issues: CalculationIssue[];
  certification: Certification | null;
  className?: string;
  /** Permite abrir el panel de problemas desde la barra. */
  onViewProblems?: () => void;
}

const LABELS: Record<CalculationStatus | 'PENDING', { title: string; hint: string }> = {
  VALID: { title: 'Cálculo válido', hint: 'Todas las filas se calcularon correctamente.' },
  VALID_WITH_WARNINGS: { title: 'Cálculo con advertencias', hint: 'Hay filas que se calcularon como 0 porque falta información. Revíselas antes de aprobar la ficha.' },
  INVALID: { title: 'Ficha con errores: NO es un resultado válido', hint: 'Algunas filas no pudieron calcularse (se muestran como «— error»). El precio y los totales no son válidos hasta corregirlas.' },
  NON_CONVERGED: { title: 'Cálculo no convergido: NO es un resultado válido', hint: 'Un grupo de filas se referencia mutuamente sin estabilizarse. Los importes mostrados no son un resultado contable.' },
  PENDING: { title: 'Cálculo pendiente', hint: 'Esperando los datos de la ficha.' },
};

export function CostCalculationStatusBar({ status, issues, certification, className, onViewProblems }: Props) {
  const critical = issues.filter((i) => i.severity === 'CRITICAL');
  const warnings = issues.filter((i) => i.severity === 'WARNING');
  const pendingMethodology = certification && certification.methodology.validationStatus !== 'verified';

  const tone =
    status === 'VALID' ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/50 text-emerald-800 dark:text-emerald-200'
    : status === 'VALID_WITH_WARNINGS' ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800/50 text-amber-800 dark:text-amber-200'
    : status === 'PENDING' ? 'bg-muted border-border text-muted-foreground'
    : 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-800/50 text-red-800 dark:text-red-200';

  const Icon = status === 'VALID' ? CheckCircle2 : status === 'VALID_WITH_WARNINGS' ? AlertTriangle : status === 'PENDING' ? RefreshCw : XCircle;

  const first = critical[0] ?? warnings[0];
  const list = [...critical, ...warnings].slice(0, 3);

  return (
    <section
      role="status"
      aria-live="polite"
      data-testid="calculation-status-bar"
      data-status={status}
      className={cn('mx-2 mt-2 rounded-xl border px-3 py-2 text-xs', tone, className)}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
        <strong className="font-semibold uppercase tracking-wide">{LABELS[status].title}</strong>
        {status !== 'PENDING' && (
          <span className="opacity-80">
            {critical.length > 0 && `${critical.length} error${critical.length > 1 ? 'es' : ''}`}
            {critical.length > 0 && warnings.length > 0 && ' · '}
            {warnings.length > 0 && `${warnings.length} advertencia${warnings.length > 1 ? 's' : ''}`}
          </span>
        )}
        {pendingMethodology && (
          <span className="inline-flex items-center gap-1 rounded-full bg-black/5 dark:bg-white/10 px-2 py-0.5">
            <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
            Metodología con tasas pendientes de validación normativa
          </span>
        )}
        {certification && (
          <span className="opacity-70">
            {certification.normativelyVerified ? 'Certificable' : 'No certificable'}
            {' · '}{certification.methodology.code} v{certification.methodology.version}
          </span>
        )}
        {onViewProblems && list.length > 0 && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onViewProblems}
            className="ml-auto h-auto px-2 py-0.5 text-xs underline underline-offset-2"
          >
            Ver detalles ({critical.length + warnings.length})
          </Button>
        )}
      </div>
      <p className="mt-1 leading-snug">{LABELS[status].hint}</p>
      {first && (
        <ul className="mt-1 space-y-0.5">
          {list.map((i, idx) => (
            <li key={`${i.code}-${i.rowId ?? ''}-${idx}`} className="flex gap-2">
              <span className="shrink-0 font-semibold uppercase opacity-70">{i.severity === 'CRITICAL' ? 'Error' : 'Aviso'}{i.rowId ? ` · fila ${i.rowId}` : ''}:</span>
              <span>{i.message}</span>
            </li>
          ))}
          {critical.length + warnings.length > list.length && (
            <li className="opacity-70">… y {critical.length + warnings.length - list.length} más</li>
          )}
        </ul>
      )}
    </section>
  );
}

export default CostCalculationStatusBar;
