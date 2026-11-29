# G2-M13 — Propuesta de regularización de los 4 vales reales de ENERVIDA
## CP-MASTER-001 (V2) · Ciclo 2 · 2026-11-29 · SOLO LECTURA — nada ejecutado

Propietario confirmó (2026-11-29, «sí son vales reales, última vez que lo confirmo»): **los 4 documentos son operaciones REALES**. Este documento presenta, por vale, la evidencia de prerrequisitos exigida por la compuerta G2-M13 (§5.6 y §19 de la misión). **La regularización NO se ejecutará hasta recibir la frase exacta.**

## 0. Estado de los 4 prerrequisitos globales de G2-M13

| Prerrequisito | Estado | Evidencia |
|---|---|---|
| Bug de contabilización corregido | **✓ EN PRODUCCIÓN** | PR #1752 fusionado + migración 20261129120000 APLICADA §11g el 2026-11-29 ~16:15Z (POST 9/9 marcas, datos intactos); PR #1753 de cierre de superficie abierto |
| Probado en E2E | ✓ | Batería cp-fin-vale-posting-battery.mjs **BATTERY-PASS** (PR #1752): asiento posted equilibrado en generación activa por el camino real de la app; reintento idempotente |
| No existen asientos previos para los 4 vales | ✓ | `fin_entries WHERE document_type='VALE_SALIDA' AND document_id = vale` = **0 filas** para los 4 (verificado 2026-11-29T17:15Z y re-verificado en PRE §11g; sin DELETEs en el libro desde el 19-nov) |
| Naturaleza documental | ✓ | Vales de salida reales (decisión del propietario; conceptos «Transferencia…» son NOTAS, no transferencias intertienda — §3.2 de la misión; no se crea recepción ficticia en Ferrocarril) |
| Costo fiable por línea | **ver §2** — demostrado para el 99,994% del importe; las líneas semilla documentadas |
| Cuentas propuestas y asientos esperados | **ver §3** |
| Efecto en inventario | ✓ NULO (la salida de inventario YA ocurrió en su momento; la regularización SOLO contabiliza) |

## 1. Los 4 vales (cabeceras verificadas en vivo)

| Documento | Fecha | Nota | Líneas | total_cost | store |
|---|---|---|---|---|---|
| VS-000241-2026 | 23-11 17:04 | «Salida para la tienda del Ferrocarril. Transferencia.» | 2 | 16.801,00 CUP | ENERVIDA |
| VS-000242-2026 | 24-11 | «Mantenimiento de la orden del Pastor…» | 1 | 1,00 CUP | ENERVIDA |
| VS-000243-2026 | 24-11 | «Transferencia al Ferrocarril.» | 1 | 1,00 CUP | ENERVIDA |
| VS-000244-2026 | 24-11 | «Transferencia para el Ferrocarril.» | 1 | 5,00 CUP | ENERVIDA |

Estado: `completed` · confirmación (confirmed_at) NULL — irrelevante para la cobertura (NULL en los 241 vales, incluidos los 203 cubiertos) · creador: Admin Demo (superadmin del propietario, identidad verificada ciclo 1) · **0 asientos en cualquier generación**.

## 2. Costos por línea — investigación (solo lectura)

### VS-000241-2026 (16.801,00 CUP — el material)

| Línea | Producto | Cant. | Costo unit. | Importe | Fiabilidad del costo |
|---|---|---|---|---|---|
| 1 | SKU 88 · Cable Solar Rojo 4mm (id 3c072e9a…) | 20 | 840,00 | 16.800,00 | **DEMOSTRABLE**: adquisición real documentada — recibo `41b16484-6d8a-4eb9-a590-30a7977945ea` del 26-oct-2026 (active, total 336.000,00 CUP): 400 unidades @ 840,00 (= 336.000). `cost_average` = 840 desde entonces; todas las ventas/vales posteriores de SKU 88 usaron 840 (flujo de costo verificado en stock_movements) |
| 2 | SKU 273 · Cable para Ecoflow (id a69286d3…) | 1 | 1,00 | 1,00 | **Registrado**: su PROPIA recepción del 23-nov (misma tarde, 17:02) ingresó 1 unidad @ 1,00 — el 1,00 es el costo de adquisición registrado en el sistema ese mismo día. Materialidad: 0,006% del vale |

### VS-000242/243/244-2026 (1, 1 y 5 CUP)

| Vale | Línea | Producto | Cant. | Costo | Origen del 1,00 |
|---|---|---|---|---|---|
| VS-000242 | SKU 154 · Breckera de 12 posiciones | 1 | 1,00 | 1,00 | Recepciones históricas SIEMPRE a 1,00 (6 @1 el 1-oct y 6 @1 el 10-oct); cost_average=1,00 — valor semilla registrado |
| VS-000243 | SKU 133 · Ventiladores recargables | 1 | 1,00 | 1,00 | Recepciones SIEMPRE a 1,00 (24 @1 6-oct, 12 @1 10-oct, 6 @1 7-nov); cost_average=1,00 |
| VS-000244 | SKU 133 | 5 | 1,00 | 5,00 | Ídem |

**Lectura honesta (§5.3 de la misión)**: el costo 840 del SKU 88 es un costo contable fiable demostrado con documento de adquisición. Los 1,00 de SKU 133/154/273 son los costos de adquisición REGISTRADOS en sus recepciones (semilla del sistema en cada entrada), usados de forma consistente por TODO el flujo histórico de estos SKU (todas sus ventas y vales previos contabilizados usaron exactamente esos valores — p. ej. VS-000153/208 de SKU 133 @1, VS-000201 de SKU 154 @1, ya en el libro). Contabilizarlos por 1,00 es consistente con la base de costos del propio libro; NO se recomienda inventar otros valores.

## 3. Cuentas y asientos propuestos (regla VALE_SALIDA v1 activa, global, desde 13-nov)

Plantilla viva de la regla (evento `reconocimiento`, condición `costo_cup > 0`):
- **Débito**: `GAS_VALES` — «Consumo interno de mercancías (vales)» (gasto/gasto_operacional) por `costo_cup`
- **Crédito**: `ACT_INVENTARIO` — «Inventario de mercancías» (activo/activo_corriente) por `costo_cup`

| Vale | Asiento propuesto (evento reconocimiento, generación ACTIVA GEN-3 de ENERVIDA) |
|---|---|
| VS-000241 | D GAS_VALES 16.801,00 / C ACT_INVENTARIO 16.801,00 |
| VS-000242 | D GAS_VALES 1,00 / C ACT_INVENTARIO 1,00 |
| VS-000243 | D GAS_VALES 1,00 / C ACT_INVENTARIO 1,00 |
| VS-000244 | D GAS_VALES 5,00 / C ACT_INVENTARIO 5,00 |
| **Total** | **16.808,00 CUP** (4 asientos equilibrados, uno por vale) |

**Mecánica de ejecución** (cuando llegue la compuerta): una llamada por vale a `fin_post_document('VALE_SALIDA', <id>, 'reconocimiento')` — el motor lee `costo_cup` del vale (total_cost YA definitivo: 16.801/1/1/5) y contabiliza en GEN-3, creando asiento equilibrado con los movimientos GAS_VALES/ACT_INVENTARIO. Sin duplicación posible (idempotencia por documento+evento+generación). Sin re-movimientos de inventario (la salida física ya ocurrió; regularizar SOLO contabiliza).

## 4. Efecto en indicadores (verificado con la semántica del motor)

- GEN-3 de ENERVIDA: `GAS_VALES` +16.808,00 · `ACT_INVENTARIO` −16.808,00. Ambas categorías ya existen en el libro (GAS_VALES 810.567,06 en GEN-3 — +2,07%).
- Estado de cobertura de vales de ENERVIDA tras regularizar: 207/241 (con las 4 líneas de costo>0; los 34 de costo 0 quedan como SKIP_SIN_EFECTOS pendientes — visibles e investigables por diseño §5.5).

## 5. Solicitud de la compuerta

Cuando decidas ejecutar, responde con la frase EXACTA (nada se ejecuta antes):

```
AUTORIZO REGULARIZACIÓN VALES ENERVIDA PROD: <UUID completo ENERVIDA> | VS-000241-2026, VS-000242-2026, VS-000243-2026, VS-000244-2026
```

UUID de ENERVIDA: `5e6fe821-5465-48b1-b3f1-3aa3182edc38`. La ejecución se hará: E2E primero (asientos propuestos exactos), producción UNA vez (§11g), con PRE/POST y evidencia al expediente.
