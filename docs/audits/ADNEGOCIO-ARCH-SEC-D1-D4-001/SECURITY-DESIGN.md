# ADNEGOCIO-ARCH-SEC-D1-D4-001 — Diseño de seguridad

## 1. Semántica final de cada corrección

### D1 — `service_reception_links.srl_insert_authenticated`
`WITH CHECK` **bilateral**: exige simultáneamente (contra los registros reales):
1. El SERVICIO referenciado pertenece a una tienda accesible para el actor
   (`has_store_access(rs.store_id)`).
2. La RECEPCIÓN referenciada pertenece a una tienda accesible
   (`has_store_access(r.store_id)`).

Un vínculo entre recursos de tiendas distintas (o inaccesibles) queda rechazado con 42501.

### D2 — `service_cost_distributions.scd_insert_authenticated`
`WITH CHECK` **bilateral**: servicio accesible Y recepción propietaria del
`receipt_item` accesible (join `receipt_items ri → receipts r`). La distribución no
puede cruzar tiendas.

### D3 — RPC `get_product_cost_analysis`
La condición de tienda se aplica al **PROPIO join** de `service_cost_distributions`
(no basta filtrar el join a `received_services`, porque el importe procede de `scd`):

```sql
LEFT JOIN service_cost_distributions scd
  ON scd.receipt_item_id = ri.id
  AND EXISTS (
    SELECT 1 FROM received_services rsx
    WHERE rsx.id = scd.service_id
      AND rsx.status = 'active'
      AND rsx.store_id = p_store_id
  )
```

Una distribución cuyo servicio activo no es de la tienda del análisis NO se une →
`service_amount` 0 (exclusión del importe externo). **Preservado sin cambios:** firma,
parámetros, tipos de retorno, SECURITY DEFINER, `search_path` (`pg_catalog, public,
pg_temp`), propietario (`postgres`), grants EXECUTE (`postgres=X`, `service_role=X`),
canal legítimo `service_role`, y el resto de cálculos (CP-BRA-001: sin cambios de
reglas de negocio — misma expresión de importe `COALESCE(scd.distribution_amount, 0)`).

### D4 — `service_production_order_links.spol_read`
`USING` acotado a la tienda del servicio: el autenticado solo consulta vínculos cuyo
servicio pertenece a una tienda accesible (mismo patrón de `srl_select_authenticated` /
`scd_select_authenticated` del dominio). Fin de `USING (true)`.

## 2. Propiedades del artefacto

- **Idempotencia:** `DROP POLICY IF EXISTS` + `CREATE POLICY`; `CREATE OR REPLACE
  FUNCTION`. Re-ejecutable sin daño (probado en la batería).
- **Guardas fail-closed:** si las tablas o el RPC no existen (replay de un baseline sin
  ellas) → `RAISE NOTICE` + salida limpia (el replay E2E no debe romperse).
- **Verificación interna fail-closed (dentro de la propia transacción):** expresiones
  D1/D2/D4 correctas, firma/retorno/SD/search_path/ACL del RPC intactos, presencia de
  las 7 políticas no relacionadas del dominio (`srl_select_authenticated`,
  `srl_update_deny`, `srl_delete_deny`, `scd_select_authenticated`, `scd_update_deny`,
  `scd_delete_deny`, `spol_write`), conteo de filas PRE=POST. Cualquier desviación →
  `RAISE EXCEPTION` → `ROLLBACK` completo.
- **Cero DML comercial · RLS nunca se toca · cero GRANT/REVOKE nuevos · cero cambios de
  reglas de negocio.**
- **Reversibilidad:** rollback documentado que restaura EXACTAMENTE el PRE (cuerpos
  unilaterales, `USING (true)`, RPC sin acote), con advertencia de que restaurarlo
  REABRE D1-D4. Probado en CostproE2E (restaura PRE y re-aplica sin error).
- **Replay:** compatibilidad verificada — manifiesto regenerado con el generador
  canónico: **259 migraciones incluidas**, `--check` MATCH, sin duplicados.

## 3. Canales y roles

| Rol | Efecto tras la migración |
|---|---|
| `anon` | Sin grants directos en estas tablas (estado previo conservado); RLS default-deny. |
| `authenticated` | INSERT/SELECT limitados a tiendas accesibles (D1/D2/D4); sin acceso al RPC (EXEC solo service_role, conservado). |
| `service_role` | `bypassrls` + grants conservados; EXECUTE del RPC conservado; operativa legítima intacta (batería). |
| `postgres` | Propietario; canal privilegiado intacto. |

## 4. Riesgos y mitigaciones

- **Falsos positivos de escritura legítima cross-store:** ninguna ruta de aplicación
  legítima escribe cross-store (la API `links` valida ambas tiendas en código y
  `distribute` resuelve la tienda real en servidor — verificado en F1 continuación);
  la batería confirma operativa misma-tienda intacta.
- **Contaminación histórica:** 0 filas cross-store en producción (PRE verificado) → el
  acote D3 no altera resultados existentes legítimos.
- **Fidelidad del contrato del RPC:** verificación PRE=POST dentro de la transacción y
  en el aplicador productivo (marcas de contrato).
