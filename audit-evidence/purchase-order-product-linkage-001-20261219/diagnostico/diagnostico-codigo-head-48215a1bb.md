# Diagnóstico en HEAD real — PURCHASE ORDER PRODUCT LINKAGE FIX 001

**Base auditada:** `48215a1bb5d8050646f84a34ddee90b8d5fae7d9` (`origin/main`, verificado por
`git ls-remote` + GitHub API al inicio de la misión; los 3 check-runs del SHA estaban en
`success` — Unit & Integration Tests, Security Audit, TypeCheck + Lint + Unit Tests + Build).
Cada punto de quiebre se re-verificó sobre el código REAL de ese SHA (no se hereda el
diagnóstico del piloto anterior ni se asume que el código no cambió).

## Cadena rota OC↔producto (reproducida en `origin/main` real)

### 1. `FormItem` no guarda `product_id` — `PurchaseOrdersView.tsx` (HEAD, líneas 99-105)

```ts
interface FormItem {
  product_name: string;
  sku: string;
  quantity_ordered: number;
  unit_cost: number;
  unit_of_measure: string;
}
```
El modelo de línea del formulario carece del campo `product_id`: no hay dónde guardar la
selección aunque existiera un selector (que tampoco existía: el campo era un `<input>` de
texto libre «Nombre del producto»).

### 2. `handleSubmit`/`cleanItems` descarta cualquier id — HEAD, líneas 561-569

```ts
const cleanItems = items
  .filter((i) => i.product_name.trim() !== '')
  .map((i) => ({
    product_name: i.product_name.trim(),
    sku: i.sku.trim() || undefined,
    quantity_ordered: Number(i.quantity_ordered) || 0,
    unit_cost: Number(i.unit_cost) || 0,
    unit_of_measure: i.unit_of_measure,
  }));
```
El payload enviado a `POST /api/purchase-orders` nunca contiene `product_id`.

### 3. El endpoint EXIGE `product_id` (no se relajó ni se tocará) — `src/app/api/purchase-orders/route.ts`

- Líneas 82-89 (v2.24.0, endurecimiento `fffdfd952`, parity con `register_reception` B4):
  `if (!item.product_id) → 400 "Item inválido: product_id requerido (item \"...\")"`.
- Línea 136: `400 "product_id requerido en todos los items"`.

**Contraste en vivo (BD aislada, run PO-LNK-20261219-A3/A4):** payload idéntico al que el
modal antiguo enviaba (sin `product_id`) → **400** con `product_id` en el cuerpo; el mismo
flujo POR UI con el selector nuevo → **201 + borrador persistido** (ver
`e2e/evidencia-vinculo-320.json`, `e2e/evidencia-vinculo-1280.json`). Lineaje del
descubrimiento: `audit-evidence/purchase-order-create-modal-mobile-legibility-pilot-001-20261218/sonda-api-contrato.json`
(mismo contrato, SHA anterior — re-verificado aquí en el SHA actual).

### 4. La RPC `create_purchase_order` valida pertenencia a la tienda (intacta) — `supabase/migrations/20260808000004_v2_24_g4_create_purchase_order_final.sql`

- Líneas 110-113: el producto debe existir con `p.store_id = p_store_id`, si no →
  `RAISE EXCEPTION 'ERR_PRODUCT_NOT_IN_STORE: product % not in store %'`.
- Línea 36: `has_store_access(p_store_id)` (RLS/permisos del usuario) intacto.

### 5. Los datos ya traían el id: `usePurchaseOrders.ts` (HEAD, línea 55) y sugerencias

- El tipo de elemento del hook ya declara `product_id?: string | null` (soporte preexistente).
- En el HEAD, `PurchaseOrdersView.tsx` línea 431-432: `interface Suggestion { product_id: string; ... }`
  y la analítica devuelve `product_id` por producto (líneas 421-457) — PERO la conversión a
  `FormItem` (líneas 523-529) lo descartaba:

```ts
const newItems: FormItem[] = finalSuggestions.map((s) => ({
  product_name: s.name,
  sku: s.sku || '',
  quantity_ordered: s.recommended_qty,
  unit_cost: s.unit_cost,
  unit_of_measure: 'unidad',
}));
```

## Conclusión

El defecto está EXCLUSIVAMENTE en el borde UI del modal de creación (modelo de línea +
payload + conversión de sugerencias). La capa de servidor (endpoint + RPC + RLS) ya exigía y
protegía el vínculo. La corrección, por tanto, se limita a la UI (misión §A-D), sin tocar
validaciones, RPC, RLS ni contratos de datos.
