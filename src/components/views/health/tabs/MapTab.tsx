import React from 'react';
import { Layers, ExternalLink, Camera } from 'lucide-react';
import { SignalChip } from '../components/ControlSignals';
import { metricDisplay } from '@/lib/control-center/scenario';
import type { ControlCenterReadModel } from '@/lib/control-center/schema';

/**
 * CENTRO DE CONTROL — MAPA (ADNEGOCIO-ENGINEERING-CONTROL-CENTER-001).
 *
 * Mapa del producto en cinco capas, de la superficie pública a la gobernanza.
 * Cada métrica cita su fuente canónica; las que no tienen medición vigente se
 * muestran como «Baseline pendiente» — nunca se inventa un número.
 */

const LAYER_ICONS = ['🌍', '🧭', '🔌', '🗄️', '⚖️'];

export const MapTab: React.FC<{ controlCenter: ControlCenterReadModel }> = ({ controlCenter }) => {
  const { layers } = controlCenter.mapa;

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
      {/* Cabecera del mapa: qué es y de qué fotografía proviene */}
      <section className="rounded-2xl bg-card border border-border/50 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-xs font-black uppercase tracking-tight flex items-center gap-2">
              <Layers className="w-4 h-4 text-primary" />
              Mapa del producto — cinco capas
            </h2>
            <p className="mt-2 max-w-3xl text-[11px] font-semibold text-muted-foreground leading-relaxed">
              {controlCenter.product.name} se lee de fuera hacia dentro: lo que ve el mundo, lo que opera el negocio, los
              contratos que lo gobiernan, los datos que protege y las reglas con las que evoluciona. Cada métrica cita su
              documento canónico; «Baseline pendiente» marca lo que aún no tiene medición vigente.
            </p>
          </div>
          <div className="flex items-center gap-2 text-[9px] font-bold uppercase tracking-widest text-muted-foreground">
            <Camera className="w-3.5 h-3.5" />
            Fotografía {controlCenter.source.fotografia} · SHA {controlCenter.source.sha}
          </div>
        </div>
      </section>

      {/* Las cinco capas, apiladas de la superficie a la gobernanza */}
      <div className="space-y-4">
        {layers.map((layer, idx) => (
          <section
            key={layer.id}
            className="rounded-2xl bg-card border border-border/50 p-5 relative overflow-hidden"
            aria-label={`Capa ${layer.id}: ${layer.name}`}
          >
            {/* Riel de profundidad: indica la posición de la capa en la pila */}
            <div className="absolute left-0 top-0 bottom-0 w-1 bg-gradient-to-b from-primary/40 via-primary/10 to-transparent" aria-hidden="true" />
            <div className="flex flex-wrap items-start justify-between gap-3 pl-2">
              <div className="flex items-start gap-3 min-w-0">
                <span className="text-2xl leading-none shrink-0 mt-0.5" aria-hidden="true">{LAYER_ICONS[idx] ?? '▪'}</span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[9px] font-black uppercase tracking-[0.2em] text-muted-foreground">Capa {layer.id}</span>
                    <h3 className="text-sm font-black uppercase tracking-tight truncate">{layer.name}</h3>
                  </div>
                  <p className="text-[10px] font-bold uppercase tracking-widest text-primary/80">{layer.tagline}</p>
                  <p className="mt-2 text-[11px] font-semibold text-muted-foreground leading-relaxed max-w-3xl">
                    {layer.description}
                  </p>
                </div>
              </div>
            </div>

            {/* Métricas de la capa: valor real o «Baseline pendiente» */}
            <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2.5 pl-2">
              {layer.metrics.map((metric) => {
                const display = metricDisplay(metric);
                return (
                  <div
                    key={metric.label}
                    className="rounded-xl border border-border/40 bg-background/50 p-3"
                    title={`${metric.evidenceClass} · ${metric.source}`}
                  >
                    <div className="text-[9px] font-black uppercase tracking-widest text-muted-foreground leading-tight">
                      {metric.label}
                    </div>
                    {display.pending ? (
                      <SignalChip tone="idle" className="mt-1.5" title={`${metric.source} — ${metric.note ?? 'sin medición vigente'}`}>
                        Baseline pendiente
                      </SignalChip>
                    ) : (
                      <div className="mt-1 text-lg font-black tracking-tight leading-none">{display.value}</div>
                    )}
                    <div className="mt-1.5 text-[8px] font-bold uppercase tracking-widest text-muted-foreground/60">
                      {metric.evidenceClass} · {metric.source}
                    </div>
                    {metric.note && !display.pending && (
                      <div className="mt-1 text-[9px] font-semibold text-muted-foreground/70 leading-snug">{metric.note}</div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Fuentes canónicas de la capa */}
            <div className="mt-3 pl-2 flex flex-wrap items-center gap-x-4 gap-y-1">
              <span className="text-[8px] font-black uppercase tracking-widest text-muted-foreground/60 flex items-center gap-1">
                <ExternalLink className="w-3 h-3" /> Fuente canónica
              </span>
              {layer.sourceDocs.map((doc) => (
                <span key={doc} className="font-mono text-[9px] text-muted-foreground/80">{doc}</span>
              ))}
            </div>
          </section>
        ))}
      </div>

      {/* Nota de honestidad del mapa */}
      <p className="text-[9px] font-semibold text-muted-foreground/70 leading-relaxed">
        El mapa es una proyección documental del repositorio (fotografía {controlCenter.source.fotografia}); no consulta
        la base de datos ni los servicios en vivo. Las cifras provienen de los documentos canónicos citados en cada capa y
        su método está documentado en QUALITY-BASELINE.md.
      </p>
    </div>
  );
};
