# Motor de Fichas de Costo — motor v2 (`ENGINE_VERSION = '2.0.0'`)

Este módulo calcula una **Ficha de Costo** (modelo oficial de la Resolución 148/2023 del MFP,
Cuba) a partir de una ficha declarativa (`FichaJSON`) y devuelve un resultado **estructurado y
auditable**: nunca convierte un error en `0`. La misma implementación se usa desde el editor,
el cálculo individual, la generación masiva y las exportaciones (§7).

> Reescrito en la misión `cost-sheets-engine-integrity-001`. El texto anterior describía un solver
> con amortiguación (`damping`): **ya no existe** (§5). `meta.damping` se acepta en el esquema
> solo por compatibilidad y se ignora.

## 1. Modelo de entrada (`types.ts`, `schemas.ts`)

```ts
interface FichaJSON {
  meta: { id; name; currency; decimals; allowFormulas?; maxIter?;
          methodology?; methodologyVersion?; templateKey? };
  rows: CostRow[];      // id · classification · label · type · formaCalculo · fórmulas · coeficiente · valorHistorico
  anexos: CalculatedAnnex[];
  rules?: Rule[];       // pueden sustituir la fórmula de una fila (ver abajo); el cambio queda anotado
}
```

- `rules[]`: una regla `enabled` con `formulaOverride` sustituye la fórmula de las filas cuya
  clasificación empieza por `targetClassification` (y `targetType`, si se indica); gana la de
  mayor `priority`. La fila calculada lo registra (`type = 'RULE_APPLIED'` y la nota
  «Regla «nombre» aplicada»), de modo que el reemplazo nunca es invisible.
- `type`: `COST | MARGIN | TAX | TOTAL | INFO`. Cuando la ficha declara `meta.methodology`, el
  papel de una fila se deduce del registro metodológico (`rowRoleFor`); un `type` explícito
  prevalece.
- `formaCalculo`: `FIJO`, `ANEXO`, `IMPORTAR_ANEXO`, `PRORRATEO`, `COEFICIENTE`, `FORMULA`.
- `valorHistorico`, `coeficiente` e `importe` admiten `number | string | null`. El motor los
  interpreta en modo estricto (§3): vacío = `0`; cualquier otra cosa no numérica es un error.

## 2. Contrato de salida (`CalculationResult`)

| Campo | Significado |
|---|---|
| `status` | `VALID` · `VALID_WITH_WARNINGS` · `INVALID` · `NON_CONVERGED` |
| `issues[]` | `{ code, severity: CRITICAL\|WARNING\|INFO, message, rowId?, reference?, formula?, anexoId?, action? }` |
| `rows[]` | Cada fila con `total`, `exactTotal` (cadenas con la escala de la ficha), `error?`, `nonConverged?` |
| `summary` / `summaryExact` | Suma de las **filas hoja** por papel (`COST`, `MARGIN`, `TAX`); las filas `TOTAL`/`INFO` se excluyen para no duplicar |
| `converged`, `iterations`, `nonConvergedRows[]` | Resultado de la resolución de dependencias (§5) |
| `certification` | `{ certifiable, normativelyVerified, methodology, reasons[] }` |
| `resultHash` | Huella FNV-1a de los totales (independiente del orden de las filas) para detectar cambios entre versiones |
| `engineVersion` | Versión del motor que produjo el resultado |

Regla de estado: `INVALID` (algún problema CRÍTICO que no sea divergencia) > `NON_CONVERGED`
(divergencia) > `VALID_WITH_WARNINGS` > `VALID`. **Un resultado `INVALID` o `NON_CONVERGED` no es
un resultado contable**: la interfaz lo marca, las exportaciones lo bloquean y el guardado
conserva el estado junto a los importes.

Códigos de problema más frecuentes: `DIVISION_BY_ZERO`, `NON_NUMERIC_INPUT`, `INVALID_FORMULA`,
`UNDEFINED_SYMBOL`, `NOT_ALLOWED_*` (lenguaje de fórmulas), `MISSING_REF`, `MISSING_BASE`,
`MISSING_ANNEX`, `CYCLE`, `NON_CONVERGENCE`, `DEPENDENCY_ERROR`, `SEMANTIC_DISCREPANCY`,
`STRUCTURE_RULE`, `AMBIGUOUS_REF`, `DUPLICATE_ID`, `POSITIONAL_REF` (informativo).

## 3. Política decimal (`money.ts`)

- Aritmética con `decimal.js`: precisión 34 dígitos, redondeo **HALF_UP** (declarado, no
  heredado en silencio).
- Escalas: dinero 2 · tasas 6 · cantidades 4. Cada fila se redondea a `meta.decimals`
  (0–6; por defecto 2) **después** de evaluar su fórmula, y las referencias entre filas usan el
  valor ya redondeado (igual que una hoja de cálculo).
- Rango de importes: |x| < 10¹⁵. Fuera de rango → error, nunca `Infinity`.
- Entrada estricta: `''`/`null` = `0`; `'abc'`, `'1.2.3'`, `NaN` → `NON_NUMERIC_INPUT`.

## 4. Lenguaje de fórmulas restringido (`formula/evaluator.ts`)

`mathjs` se usa **solo como analizador sintáctico**. El árbol se valida contra una lista
**permitida** explícita y después lo interpreta un evaluador propio basado en `Decimal`.

| Elemento | Permitido |
|---|---|
| Nodos | `ConstantNode`, `SymbolNode`, `OperatorNode`, `FunctionNode`, `ParenthesisNode`, `ConditionalNode` |
| Operadores | `+ - * / ^`, comparaciones, `and or not`, `? :` |
| Funciones matemáticas | `abs ceil floor round sqrt cbrt pow exp log log10 log2 max min sign trunc` |
| Funciones de dominio | `REDONDEO` `ROUND2` `SUMA` `PROMEDIO` `SI`/`IF` `PCT` `VALOR` |
| Referencias del motor | `ref('id')` `vh('id')` `header('k')` `GET_FILA_DATO` `GET_ANEXO_FILA_DATO` `GET_ANEXO_DATO` `SUM_ANEXO` |
| Símbolos | `quantity`/`cantidad`/`QUANTITY`, `VH`, `children`/`hijos`, `BASE_TOTAL`, `COEF`, `Anexo<Romano>`, `TotalAnexo<Romano>` |

Todo lo demás se rechaza antes de evaluarse (asignaciones, accesos a propiedades/índices,
objetos, rangos, bloques, creación de funciones, `evaluate`, `import`, `map`, `filter`,
`createFunction`,…). Límites: longitud 2000, 500 nodos, profundidad 32, exponente ≤ 1000.
`a / 0` es un error `DIVISION_BY_ZERO`; `0 / 0` solo devuelve `0` en un prorrateo y genera una
advertencia explícita.

Referencias: una referencia se resuelve primero por **ID exacto** de fila y solo después por
**clasificación**. Las plantillas del sistema conviven con dos convenciones (totales por ID,
p. ej. `ref('2.1')`, y valor histórico por numeración de posición, p. ej. `vh('4.1.1')` = VH de
la fila 4.1); una referencia posicional genera un aviso informativo `POSITIONAL_REF`.

## 5. Grafo de dependencias y convergencia (`engine.ts`)

- Se construye un grafo explícito con dos tipos de arista: `total` (`ref`, `GET_FILA_DATO`,
  `sum(children)`, base de prorrateo) y `vh` (`vhFormula`).
- Componentes fuertemente conexas mediante Tarjan. Las filas **aciclicas se resuelven en una
  pasada**; solo los ciclos reales se iteran.
- Un ciclo itera hasta estabilidad **exacta** (delta = 0) con `maxIter` (50 por defecto,
  tope 1000). **No hay amortiguación**: si no estabiliza, el resultado es `NON_CONVERGED` y
  las filas del ciclo quedan marcadas.

## 6. Metodología versionada (`methodology/registry.ts`)

Las tasas y reglas de cálculo **no viven en el código del motor**. Viven en un registro con
procedencia y vigencia: `FC-RES148-2023` v1.0.0 (vigente desde 2023-07-21, Gaceta Oficial
No. 64 Ordinaria de 2023-07-06).

| Clave | Valor | Estado |
|---|---|---|
| `CIF_MAX_PRODUCTION` / `CIF_MAX_SERVICES` | 1,5 / 1,0 sobre salario directo | `verified` (Art. 9) |
| `UTILIDAD_MAX_PRODUCCION` / `…_AGROPECUARIA` / `…_SERVICIOS` / `…_ALTA_TECNOLOGIA` | 25 % / 30 % / 15 % / 30 % | `verified` (Anexo II) |
| `SEGURIDAD_SOCIAL` / `IMPUESTO_FUERZA_TRABAJO` / `VACACIONES` / `IMPUESTO_VENTAS` | 14 % / 5 % / 9,0909 % / 10 % | `pending_validation` |
| Reglas de estructura | `5 = 1+2+3+4`, `11 = 6+7+8+9+10`, `12 = 5+11`, `14 = 12+13` | `verified` (Anexo I) |

Mientras haya tasas `pending_validation`, `certification.normativelyVerified` es `false`: la
ficha puede ser válida matemáticamente pero **no se emite como certificada**. Para registrar una
tasa como verificada hace falta la fuente normativa comprobable; no se inventan citas. La regla
histórica «utilidad ≤ 30 % del costo» no corresponde a la norma y quedó fuera del registro.

## 7. Un solo motor, un solo adaptador

`CostSheetData` (modelo de la interfaz: cabecera, secciones, anexos) se convierte a `FichaJSON`
con **un único adaptador**: `buildEngineRows` / `assembleFichaJSON` (`shared-mapping.ts`) y
`buildEngineFichaDetailed` + `injectProductIntoSheet` (`build-ficha.ts`).

| Consumidor | Entrada |
|---|---|
| Editor (`useCostSheetCalculator`) | `calculateAnnexesWithWarnings` → `buildEngineFichaWithAnnexes` → `calculateFicha` |
| `POST /api/cost-sheets/calculate` | `FichaJSONSchema` → `validateFicha` → `calculateFicha` |
| Generación masiva (`MassiveGenerator.utils`) | `injectProductIntoSheet` → `buildEngineFichaDetailed` → `calculateFicha` |
| Servicio FC (`fc-generator-service`) | idem, y `CALCULATION_FAILED` si el resultado no es válido |

La paridad editor ↔ servidor ↔ generación masiva se comprueba con una prueba dedicada
(`cost-engine-integrity.test.ts`): la misma ficha debe dar la misma huella en los tres caminos.

## 8. Reglas de presentación y exportación

- La barra `CostCalculationStatusBar` muestra siempre el estado real del cálculo y los primeros
  problemas; las filas con error se pintan como «— error».
- PDF y Excel se bloquean si el estado es `INVALID` o `NON_CONVERGED`.
- El PDF solo incluye el bloque de certificación cuando `normativelyVerified` es `true`; en caso
  contrario imprime «PENDIENTE DE VALIDACIÓN NORMATIVA» con los motivos.
- El guardado (`/api/cost-sheets/save`) conserva en la instantánea el estado, los problemas, el
  resumen exacto, la huella y la versión del motor.

## 9. Seguridad y aislamiento multitienda

Las rutas con cliente de servicio comprueban que el producto pertenezca a la tienda resuelta
(`FC_PRODUCT_STORE_MISMATCH`) y acotan sus lecturas por `store_id`. Las invariantes se verifican
de forma estática en `src/__tests__/api/fc-isolation-invariants.test.ts`. Pendientes conocidos y
propuestas: ver `worklog/29122026-cost-sheets-engine-integrity-001.md` y el registro de riesgos.

## 10. Pruebas

```bash
bunx vitest run src/__tests__/lib/cost-engine-integrity.test.ts \
                 src/__tests__/lib/cost-engine-formulas.test.ts \
                 src/__tests__/api/fc-isolation-invariants.test.ts
```

Cobertura: errores que no se convierten en cero, precisión decimal, resolución de referencias,
ciclos y convergencia, resumen por papeles, paridad entre consumidores, lista permitida de
fórmulas (incluidos intentos hostiles) y reproducibilidad por metodología.
