# Comparación drift PRE vs POST — migración 20261202000000

| Métrica | PRE (20:03:58Z) | POST (20:08:17Z) | Δ | Atribución |
|---|---|---|---|---|
| Funciones public | 674 | 674 | 0 | — |
| Funciones SECURITY DEFINER | 413 | 413 | 0 | — |
| Tablas / con RLS | 187 / 187 | 187 / 187 | 0 | — |
| Políticas · constraints · triggers · índices | 452 · 848 · 175 · 728 | 452 · 848 · 175 · 728 | 0 | — |
| FALTAN (huella certificada) | 3 | 3 | 0 | — |
| CUERPO DISTINTO | 36 | 37 | **+1** | `sync_product_stock/0` — efecto INTENCIONADO de la migración (la huella certificada aún contiene el md5 antiguo 709a9f12…; se resuelve en la gobernanza posterior regenerando certificado/surface y retirando la excepción) |
| SOBRANTES no excepcionados | 107 | 107 | 0 | — |
| Excepciones documentadas | 6 | 6 | 0 | — |
| Entradas @contract-function | 236 | 236 | 0 | — |
| FALTAN en proyecto (contrato) | 0 | 0 | 0 | — |

exit codes: PRE=1, POST=1 (ambos por la divergencia preexistente de certificación, no bloqueante para esta operación según expediente §9.7 criterio 7: «drift posterior sin divergencias nuevas bloqueantes»).

Conclusión: la ÚNICA variación de catálogo atribuible a la migración es el cuerpo de
`sync_product_stock/0` (md5 vivo cambió de 709a9f12e20d7b2ea1db7876a144a730 a la huella
nueva esperada; SHA-256 del cuerpo 699593ed…). Ningún otro objeto cambió. Las variaciones
de negocio (ninguna en conteos: 452/350/2002/5/1055 idénticos) quedan excluidas por delta 0.
