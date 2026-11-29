#!/usr/bin/env bash
# run-mobile-suite.sh — PERF-ADN-MOBILE-001 (ADNEGOCIO-MOBILE-PERF-001)
# ============================================================================
# Orquestador de la suite de rendimiento móvil (measure-mobile.js).
#
# Uso: bash scripts/perf/run-mobile-suite.sh <prefijo> [estado.json] [iter]
#   prefijo     base | after (etiqueta de los resultados)
#   estado.json storageState autenticado (obligatorio para escenarios auth)
#   iter        iteraciones por escenario (default 5)
#
# Produce: scripts/perf/results/<prefijo>-<escenario>.json
#
# Perfiles: 360×800 (suite completa) + 390×844 (confirmación: apertura y POS).
# Condiciones constantes: CPU 4× + Slow 4G (1,6 Mbps / RTT 150 ms).
set -euo pipefail

PREFIX="${1:?Uso: run-mobile-suite.sh <prefijo> [estado.json] [iter]}"
STATE="${2:-/tmp/adn-perf-state.json}"
ITER="${3:-5}"
BASE="${BASE:-http://localhost:3000}"
OUTDIR="scripts/perf/results"
mkdir -p "$OUTDIR"

run() {
  local scenario="$1"; shift
  local name; name="$(echo "$scenario" | tr ':' '-')"
  echo "── $PREFIX · $scenario ($ITER iter, 360×800, CPU 4×, Slow 4G)"
  node scripts/perf/measure-mobile.js \
    --scenario "$scenario" --iter "$ITER" --base "$BASE" \
    --viewport 360x800 --network slow4g --cpu 4 \
    --state "$STATE" \
    --out "$OUTDIR/$PREFIX-$name.json" > /dev/null
}

for v in landing-cold landing-warm; do run "$v"; done
run "auth-open"
for v in dashboard pos inventory sales-hub reports financial-statements; do
  run "nav:$v"
done
run "tap:pos"
run "tap:inventory"

# Perfil secundario 390×844 (apertura + navegación más usada)
echo "── $PREFIX · confirmación 390×844 (landing-cold, auth-open, nav:pos)"
for s in landing-cold auth-open; do
  node scripts/perf/measure-mobile.js --scenario "$s" --iter "$ITER" --base "$BASE" \
    --viewport 390x844 --network slow4g --cpu 4 --state "$STATE" \
    --out "$OUTDIR/$PREFIX-390-$s.json" > /dev/null
done
node scripts/perf/measure-mobile.js --scenario nav:pos --iter "$ITER" --base "$BASE" \
  --viewport 390x844 --network slow4g --cpu 4 --state "$STATE" \
  --out "$OUTDIR/$PREFIX-390-nav-pos.json" > /dev/null

echo "Suite completa → $OUTDIR/$PREFIX-*.json"
