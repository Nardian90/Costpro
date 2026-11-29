'use client';

import React from 'react';

/**
 * DashboardLoadingSkeleton — PERF-ADN-MOBILE-001 (ADNEGOCIO-MOBILE-PERF-001).
 *
 * CLS 0.32–0.53 medido en TODA la plataforma autenticada (objetivo ≤ 0.1).
 * Causa raíz [MEDIDO, probe-heights2.js]: el bloque dashboard del Inicio
 * cambia de altura en cascada — placeholder del dynamic import (h-40 = 160px)
 * → esqueleto/gate → contenido con esqueletos internos → contenido real —
 * y cada cambio desplaza todo lo inferior (chat de Darian incluido).
 *
 * Este esqueleto replica la composición REAL con las alturas calibradas por
 * medición directa (E2E vacío, 360×800 / 1280×800):
 *   · Resumen de Indicadores: 3 tarjetas h-[150px] (apiladas en móvil,
 *     sm:h-[130px] en 3 columnas) ≈ 504px / 164px reales.
 *   · Aside: Acciones recientes (≈206px móvil / 226px lg) + Mercado cambiario
 *     (≈290px móvil / 270px lg) ≈ 520px / 270px reales.
 *   · Ranking Comercial: tarjeta p-4 + encabezado h-10 + 4 filas h-11 ≈ su
 *     propio esqueleto interno (composición equivalente).
 *   · Resumen de actividad: grid 2/4 de píldoras h-16 ≈ 190px.
 * Solo presentación: no toca consultas ni lógica de datos.
 */

/** Bloque del encabezado (PageHeader): título+descripción+fila de acciones. */
export function DashboardHeaderSkeleton() {
  return (
    <div className="space-y-4" aria-hidden="true">
      <div className="flex items-center gap-3">
        <div className="h-9 w-9 rounded-xl bg-muted/20 animate-pulse" />
        <div className="space-y-2">
          <div className="h-6 w-48 rounded bg-muted/20 animate-pulse" />
          <div className="h-3.5 w-64 max-w-full rounded bg-muted/20 animate-pulse" />
        </div>
      </div>
      <div className="flex flex-col sm:flex-row gap-2">
        <div className="h-11 sm:w-56 rounded-xl bg-muted/20 animate-pulse" />
        <div className="h-11 sm:w-44 rounded-xl bg-muted/20 animate-pulse" />
      </div>
    </div>
  );
}

export function DashboardLoadingSkeleton() {
  return (
    <div className="flex flex-col gap-8" aria-busy="true" aria-label="Cargando panel de control">
      {/* Resumen de Indicadores — espejo del esqueleto interno de IndicatorsSummary */}
      <section className="space-y-2.5" aria-hidden="true">
        <div className="h-4 w-44 rounded bg-muted/20 animate-pulse" />
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="h-[150px] sm:h-[130px] rounded-xl bg-muted/20 animate-pulse" />
          <div className="h-[150px] sm:h-[130px] rounded-xl bg-muted/20 animate-pulse" />
          <div className="h-[150px] sm:h-[130px] rounded-xl bg-muted/20 animate-pulse" />
        </div>
      </section>

      {/* Acciones recientes (2/3) + Mercado cambiario (1/3) — mismo grid del aside */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-6 lg:gap-8 items-start" aria-hidden="true">
        <div className="lg:col-span-2">
          <div className="h-4 w-36 rounded bg-muted/20 animate-pulse mb-3" />
          <div className="space-y-2">
            <div className="h-[54px] rounded-xl bg-muted/20 animate-pulse" />
            <div className="h-[54px] rounded-xl bg-muted/20 animate-pulse" />
            <div className="h-[54px] rounded-xl bg-muted/20 animate-pulse" />
          </div>
        </div>
        <div>
          <div className="h-4 w-32 rounded bg-muted/20 animate-pulse mb-3" />
          <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
            <div className="h-1 w-full bg-gradient-to-r from-primary/50 via-primary/20 to-transparent" />
            <div className="p-4 space-y-2.5">
              <div className="h-3 w-28 rounded bg-muted/40 animate-pulse" />
              <div className="h-7 w-44 rounded bg-muted/40 animate-pulse" />
              <div className="pt-2.5 space-y-1.5">
                <div className="h-2.5 w-full rounded bg-muted/40 animate-pulse" />
                <div className="h-2.5 w-full rounded bg-muted/40 animate-pulse" />
                <div className="h-2.5 w-3/4 rounded bg-muted/40 animate-pulse" />
              </div>
              <div className="h-8 w-full rounded-lg bg-muted/40 animate-pulse" />
            </div>
          </div>
        </div>
      </section>

      {/* Ranking Comercial — espejo del esqueleto interno de CommercialRanking */}
      <section className="rounded-xl border border-border bg-card p-4 shadow-sm space-y-3" aria-hidden="true">
        <div className="h-10 rounded-lg bg-muted/20 animate-pulse" />
        <div className="space-y-2">
          <div className="h-11 rounded-lg bg-muted/20 animate-pulse" />
          <div className="h-11 rounded-lg bg-muted/20 animate-pulse" />
          <div className="h-11 rounded-lg bg-muted/20 animate-pulse" />
          <div className="h-11 rounded-lg bg-muted/20 animate-pulse" />
        </div>
      </section>

      {/* Resumen de actividad — mismo grid 2/4 de los SummaryPill */}
      <section className="space-y-4" aria-hidden="true">
        <div className="h-4 w-36 rounded bg-muted/20 animate-pulse" />
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="h-16 rounded-xl bg-muted/20 animate-pulse" />
          <div className="h-16 rounded-xl bg-muted/20 animate-pulse" />
          <div className="h-16 rounded-xl bg-muted/20 animate-pulse" />
          <div className="h-16 rounded-xl bg-muted/20 animate-pulse" />
        </div>
      </section>
    </div>
  );
}
