# Informe de deriva — wthkddeleylijmonclxg — 2026-12-01T20:22:35.105Z

| Métrica | Valor |
|---|---|
| Funciones public (todas) | 674 |
| Funciones SECURITY DEFINER | 413 |
| Tablas / con RLS | 187 / 187 |
| Políticas · constraints · triggers · índices (public) | 452 · 848 · 175 · 728 |

## 1. Huella certificada (docs/security/certified-function-fingerprint.json)

- FALTAN en el proyecto (3): activate_master_product/p_master_id uuid, p_store_id uuid, p_user_id uuid, create_master_product/p_store_id uuid, p_sku text, p_name text, p_description text, p_image_path text, p_barcode text, p_barcode_type text, p_unit_of_measure text, p_is_service boolean, p_local jsonb, p_user_id uuid, create_sale_v2/p_store_id uuid, p_seller_id uuid, p_items jsonb, p_payment_method text, p_discount_type text, p_discount_value numeric, p_applied_taxes jsonb, p_tax_amount numeric, p_total_amount numeric, p_subtotal numeric, p_cash_amount numeric, p_transfer_amount numeric, p_zelle_amount numeric, p_sale_currency text, p_sale_exchange_rate numeric, p_customer_id uuid, p_customer_name text, p_supervisor_user_id uuid, p_idempotency_key text, p_operation_date timestamp with time zone, p_user_id uuid, p_supervisor_token_jti text, p_supervisor_scope jsonb, p_discount_reason text, p_notes text, p_payment_incidents jsonb, p_cash_received_cup numeric, p_cash_received_usd numeric, p_change_given_cup numeric, p_change_given_usd numeric, p_change_currency text, p_payment_components jsonb, p_customer_code text, p_customer_address text
- CUERPO DISTINTO (36): adjust_sale_payment/p_transaction_id uuid, p_user_id uuid, p_payment_method text, p_cash_amount numeric, p_transfer_amount numeric, p_zelle_amount numeric, p_sale_currency text, p_sale_exchange_rate numeric, p_items_price_adjustments jsonb, p_discount_type text, p_discount_value numeric, p_reason text, close_cash_shift/p_closure_id uuid, p_declared_cash numeric, p_declared_vouchers numeric, p_declared_cash_usd numeric, p_notes text, p_user_id uuid, close_production_order_v2/p_order_id uuid, p_store_id uuid, p_seller_id uuid, p_final_amount numeric, p_final_method text, p_final_currency text, p_exchange_rate numeric, p_output_product_id uuid, p_output_quantity numeric, p_user_id uuid, p_idempotency_key text, close_service_order_as_sale/p_order_id uuid, p_store_id uuid, p_seller_id uuid, p_payment_method text, p_currency text, p_exchange_rate numeric, p_user_id uuid, confirm_inventory_adjustment/p_adjustment_id uuid, p_user_id uuid, confirm_pending_reception/p_receipt_id uuid, p_user_id uuid, p_operation_date timestamp with time zone, create_devolution_v2/p_store_id uuid, p_items jsonb, p_reason text, p_user_id uuid, p_original_transaction_id uuid, p_payment_method text, p_customer_id uuid, p_customer_name text, p_notes text, p_idempotency_key text, p_operation_date timestamp with time zone, p_refund_currency text, create_transfer/p_origin_store_id uuid, p_destination_store_id uuid, p_items jsonb, p_notes text, p_transaction_id uuid, p_operation_date timestamp with time zone, p_user_id uuid … (+28)
- SOBRANTES no excepcionados (107): account_payroll/p_payroll_id uuid, p_user_id uuid, activate_master_product/p_master_id uuid, p_store_id uuid, p_user_id uuid, p_operational_class product_operational_class, add_reception_items/p_receipt_id uuid, p_items jsonb, p_user_id uuid, assign_next_catalog_sku/p_store_id uuid, assign_receipt_document_number/, assign_store_code/, can_create_reception/p_user_id uuid, p_store_id uuid, can_manage_payroll_as/p_user_id uuid, p_store_id uuid … (+99)
- Excepciones documentadas: 6

## 2. Superficie del contrato de seguridad (contract-surface.sql)

- Entradas @contract-function: 235
- FALTAN en el proyecto (0): ninguna

## 3. Estado del replay (solo CostproE2E)

- No disponible (la tabla de estado del replay no existe en este proyecto o la consulta falló).

> Informe SOLO LECTURA. No es gate de CI. Sin PII. Registrar en audit-evidence/ antes y después de cada aplicación en producción.
