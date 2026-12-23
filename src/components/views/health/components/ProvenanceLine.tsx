import React from 'react';
import { FileText, GitCommitHorizontal } from 'lucide-react';
import type { SourceRef } from '@/lib/engineering-control/schema';

/**
 * ADNEGOCIO-ENGINEERING-CONTROL-CENTER-001 — Línea de procedencia.
 * Toda cifra del centro de control cita su documento canónico: aquí se
 * estandariza cómo se muestra esa cita (AC-12).
 */

interface ProvenanceLineProps {
  source: SourceRef;
  /** Fecha/SHA opcional de la medición citada. */
  measuredAt?: string;
  sha?: string;
  className?: string;
}

export const sourceLabel = (source: SourceRef): string => {
  const doc = source.doc.replace(/^docs\//, '').replace(/\.md$/, '');
  return source.section ? `${doc} · ${source.section}` : doc;
};

export const ProvenanceLine: React.FC<ProvenanceLineProps> = ({
  source,
  measuredAt,
  sha,
  className,
}) => (
  <span
    className={`inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] font-medium text-muted-foreground/70 ${className ?? ''}`}
  >
    <FileText className="w-3 h-3 shrink-0" aria-hidden />
    <span className="truncate">{sourceLabel(source)}</span>
    {measuredAt && <span aria-hidden>·</span>}
    {measuredAt && <span>medido {measuredAt}</span>}
    {sha && <GitCommitHorizontal className="w-3 h-3 shrink-0" aria-hidden />}
    {sha && <span className="font-mono">{sha}</span>}
  </span>
);
