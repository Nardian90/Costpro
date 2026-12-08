# ADNEGOCIO-ARCH-INVENTORY-PILOT-009 — WORKLOG DEL EXPEDIENTE

Bitácora detallada de la ejecución. Estado, evidencia y decisiones por línea.

---

## Checkpoint 0 — 2026-12-08 (sesión 1)

- Base verificada: `main` = `2bfb3ad8f2cf…`; B-8 intacto (producción fila 94,
  Vercel READY `a72dcf757`, replay E2E pos. 249).
- Entorno: bun 1.3.14 exacto · `.env` restaurado · PM2 online (health 200).
- Métricas base certificadas: gate 310/109 · allowlist 400.
- Inventario de 13 escrituras re-auditado desde el árbol (§3 del DIAGNÓSTICO):
  - A: 3 en `transfer-service.ts` (rutas create/confirm ya existen — falta
    cancel y operation_date en create).
  - B: 9 (8 en `useClassifier.ts` + `create_supplier_local` en `useSuppliers.ts`);
    `delete_master_party` con ACL solo service_role → puerta con verificación
    server-side espejo + actor de sesión.
  - C: 1 (`update_transaction_taxes` en `TransactionDetailsModal.tsx`) → puerta
    con JWT de sesión (la RPC exige auth.uid() ≠ NULL).
- Hallazgo GRANT re-confirmado: `costpro_transaction_adjuster` depende de
  SELECT sobre `tax_configurations` no versionado (producción manual; E2E vía
  baseline). Migración correctiva `20261208000000` = GRANT SELECT mínimo.
- Push del checkpoint 0 (rama `feat/pilot009-transfers-master-party-pos-20261208`).
