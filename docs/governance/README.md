# Centro de Control — ADNegocio (CostPro)

> **Punto de entrada único del estado real del producto.**
> Fotografía de referencia: **2026-12-22** · SHA `d982c8ce0` (`origin/main`, merge PR #1899).
> Mantenido por las misiones de documentación. Reglas de mantenimiento: [DOC-GOVERNANCE.md](./DOC-GOVERNANCE.md).

**ADNegocio (CostPro)** es un POS multi-tienda con costeo de productos (Res. 148/2023), inventario,
finanzas, mensajería WhatsApp/Telegram, reportes PDF/Excel/Word e IA integrada. Stack: Next.js 16
(App Router) + TypeScript + Supabase (Postgres con RLS) + Socket.io/PM2 local + Vercel en producción.

---

## ¿Qué estado tiene el producto?

| Consulta | Documento canónico |
|---|---|
| **Estado ejecutivo del producto** (qué funciona, qué no, qué está demostrado) | [PRODUCT-STATUS.md](./PRODUCT-STATUS.md) |
| **Problemas y acciones pendientes** (registro central priorizado) | [OPEN-ITEMS.md](./OPEN-ITEMS.md) |
| **Preparación como producto** (dictamen por dimensiones, ISO 25010 como referencia) | [PRODUCT-READINESS.md](./PRODUCT-READINESS.md) |
| **Calidad y métricas verificables** (tests, lint, gates, deuda medida) | [QUALITY-BASELINE.md](./QUALITY-BASELINE.md) |
| **Mapa de documentación** (fuente de verdad por dominio) | [DOCUMENTATION-MAP.md](./DOCUMENTATION-MAP.md) |

## Navegación por dominio

| Dominio | Fuente de verdad |
|---|---|
| Roadmap arquitectónico (F1–F16, OLAS 1–5, Responsive) | [docs/audits/ADNEGOCIO-ARCH-GLOBAL-001/ROADMAP.md](../audits/ADNEGOCIO-ARCH-GLOBAL-001/ROADMAP.md) |
| Registro de riesgos (39 riesgos, ciclo diario) | [docs/quality/business-rules/RISK-REGISTER.md](../quality/business-rules/RISK-REGISTER.md) · [risk-register.json](../quality/business-rules/risk-register.json) |
| Reglas de negocio certificadas (CP-BRA-001) | [docs/quality/business-rules/](../quality/business-rules/) (catálogo, invariantes, máquinas de estado) |
| Decisiones del propietario ratificadas | [docs/decisions/](../decisions/) |
| Seguridad (CSRF/RL, fingerprints, modelo de amenazas) | [docs/security/](../security/) · [docs/audits/ADNEGOCIO-ARCH-GLOBAL-001/DATABASE-SECURITY.md](../audits/ADNEGOCIO-ARCH-GLOBAL-001/DATABASE-SECURITY.md) |
| Pruebas E2E aisladas (CostproE2E) | [docs/e2e/](../e2e/) |
| Operación (límites, backups, cambios en producción) | [docs/OPERATIONS/](../OPERATIONS/) · [docs/BACKUP_RESTORE_FINAL.md](../BACKUP_RESTORE_FINAL.md) |
| Arquitectura interna (grafo, métricas, vistas) | [knowledge/architecture/](../../knowledge/architecture/) · [docs/architecture/VIEW_REGISTRY.md](../architecture/VIEW_REGISTRY.md) |
| Historial de misiones | [worklog/](../../worklog/) · [docs/audits/](../audits/) (expedientes) · [audit-evidence/](../../audit-evidence/) (evidencias) |
| Procedimiento de gobierno documental | [DOC-GOVERNANCE.md](./DOC-GOVERNANCE.md) |

## Resumen en 30 segundos (2026-12-22)

- **Producción viva y desplegada**: Vercel producción READY sobre `d982c8ce0` (main actual).
- **Últimos merges**: F7 Finanzas (#1897, 2026-12-22) y registro de riesgos v2.36 (#1899).
- **Bloqueo principal**: GitHub Actions con fallos de arranque sistemáticos desde el 2026-12-20
  ~23:59Z (riesgo **R-38**) — ningún CI puede verificarse en remoto hasta resolver la cuota/cuenta.
- **3 migraciones stream-ahead** pendientes de aplicación gobernada §11g (R-23/R-24/R-34).
- **Dictamen de preparación**: **READY WITH CONDITIONS** (ver [PRODUCT-READINESS.md](./PRODUCT-READINESS.md)).

---

*Documento creado por la misión `ADNEGOCIO-DOCUMENTATION-GOVERNANCE-AND-PRODUCT-READINESS-001`
(2026-12-22). Toda cifra de este centro cita su método en [QUALITY-BASELINE.md](./QUALITY-BASELINE.md)
o en el expediente de la misión.*
