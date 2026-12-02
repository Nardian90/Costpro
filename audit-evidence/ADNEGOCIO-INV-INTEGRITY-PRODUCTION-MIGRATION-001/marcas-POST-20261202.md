# Marcas POST de aplicación — migración 20261202000000
Generado: 2026-12-02 20:06:54.612804 UTC (sonda POST; PRE 2026-12-02 19:58:55.752138 UTC)

| Marca | Verificación | Resultado | Detalle |
|---|---|---|---|
| def_nueva | SHA-256 del cuerpo de sync_product_stock | PASS | 699593edb13084db45f3e917f95da272e0741f6c9ffe8a7c72c72710132daab2 |
| nuevo_cuerpo | COALESCE(NEW.balance_after, stock_current) presente y sin re-consulta | PASS | NEW.balance_after=True, reconsulta=False |
| comment_mision | Comentario de misión presente | PASS | ADNEGOCIO-ARCH-RECEPCIONES-PILOT-001: stock del producto = balance_after del mov… |
| secdef | SECURITY DEFINER conservado | PASS | pre=True post=True |
| search_path | search_path conservado | PASS | post=['search_path=public, pg_temp'] |
| owner | Propietario conservado (postgres) | PASS | postgres |
| acl | ACL sin alteraciones | PASS | {postgres=X/postgres,service_role=X/postgres} |
| fn_before_intacta | fn_sync_inventory_on_movement sin cambios | PASS | 13b6572e5ab60799f9a3e0ec3ab498576b7ec52e67ff18489f14536ac5aea6af |
| fn_before_attrs | Atributos de fn_sync_inventory_on_movement sin cambios | PASS | acl={postgres=X/postgres,service_role=X/postgres} owner=postgres |
| triggers_intactos | Los 4 triggers idénticos (texto pg_get_triggerdef) al PRE | PASS | tr_sync_inventory_after_movement · trg_auto_kardex · trg_cp_infra_020_block_truncate · trg_sync_product_stock |
| trigger:tr_sync_inventory_after_movement | Definición textual idéntica | PASS |  |
| trigger:trg_auto_kardex | Definición textual idéntica | PASS |  |
| trigger:trg_cp_infra_020_block_truncate | Definición textual idéntica | PASS |  |
| trigger:trg_sync_product_stock | Definición textual idéntica | PASS |  |
| sin_dml | Sin cambios de datos atribuibles (SQL sin DML) | PASS | delta={'products': 0, 'inventory': 0, 'stock_movements': 0, 'stores': 0, 'transactions': 0} |
| desfases_cero | Sin desfases stock_current↔inventory tras aplicar | PASS | desfases=0 |
| libro | Fila del libro presente y correcta | PASS | total 87→88, applied_at=2026-12-02 20:05:05.245998+00 |
| schema_migrations | Libro nativo sin cambios (comportamiento conocido del canal Management API) | PASS | 12 filas, max 20260615000003 |
| alcance_excluido | 20261201120000/20261201130000 siguen sin aplicar y fuera de alcance | PASS | {'update_vale_salida_pending_existe': False, 'columna_payment_status_existe': 0} |

TOTAL: 19 PASS · 0 FAIL · 19 marcas

ledger-sync-check: ver ledger-sync-check-20261202.txt (EXIT 1 por 7 discrepancias PREEXISTENTES demostradas idénticas PRE/POST en ledger-sync-PREvsPOST-simulacion.txt; el registro de esta migración no añadió ninguna).
