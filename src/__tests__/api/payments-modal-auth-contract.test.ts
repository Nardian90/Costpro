import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';

/**
 * MISIÓN SERVICIOS RECIBIDOS (2026-10-23) — contrato estático de autenticación
 * de los modales de pago a proveedor.
 *
 * Causa raíz del «Error al registrar el pago» (SRV-20261022-00085): los fetch
 * de la pestaña Pagos NO llevaban Authorization Bearer y el backend
 * (getServerSession, SEC-024 fail-closed) SOLO autentica por Bearer → 401
 * «No autorizado» degradado a un error genérico por el frontend. El historial
 * (GET) tampoco la llevaba → «Sin pagos» perpetuo, y en recepciones faltaba
 * además el store_id obligatorio (FIX-AUD5-H1).
 *
 * Los modales son componentes internos (no exportados) de sus vistas — el
 * contrato estático es la barrera de regresión (mismo patrón que
 * v2-18-0-servicios-arqueo-contract.test.ts).
 */
function src(rel: string): string {
  try {
    return readFileSync(resolve(__dirname, rel), 'utf8');
  } catch {
    return '';
  }
}

const RSV = src('../../components/views/terminal/views/received_services/ReceivedServicesView.tsx');
const RDM = src('../../components/views/terminal/views/receptions/ReceptionDetailsModal.tsx');

describe.skipIf(!RSV || !RDM)('Modales de pago a proveedor — contrato de autenticación', () => {
  describe('ReceivedServicesView.ServiceDetailModal (servicios)', () => {
    it('el GET del historial envía Authorization', () => {
      expect(RSV).toContain(
        'fetch(`/api/payments?ref_type=service&ref_id=${service.id}&store_id=${storeId}`, {'
      );
      expect(RSV).toMatch(/Authorization: `Bearer \$\{authToken\}`/);
    });

    it('el POST del pago usa authHeaders (Content-Type + Bearer)', () => {
      const postBlock = RSV.slice(
        RSV.indexOf("await fetch('/api/payments', {"),
        RSV.indexOf("await fetch('/api/payments', {") + 900
      );
      expect(postBlock).toContain('headers: authHeaders');
    });

    it('el POST envía payment_date (formatOperationDateForRPC) + idempotencia ESTABLE (ADN-009 §8)', () => {
      expect(RSV).toContain('payment_date: formatOperationDateForRPC(paymentDate)');
      // ADN-009 (§8): la clave de idempotencia es ESTABLE por intento (ref
      // regenerada al abrir/cambiar el lote; el reintento tras respuesta
      // perdida REUTILIZA la clave — replay completo, sin componentes extra).
      expect(RSV).toContain('idempotency_key: payAttemptKeyRef.current || crypto.randomUUID()');
      // y el mecanismo de estabilidad existe (fingerprint del lote + ref)
      expect(RSV).toContain('const payAttemptKeyRef = useRef<string>(\'\');');
      expect(RSV).toContain('payAttemptKeyRef.current = crypto.randomUUID();');
    });

    it('la fecha del pago se valida antes de enviar (nunca futura) y bloquea el botón', () => {
      expect(RSV).toContain('const paymentDateValidation = useOperationDateValidation(');
      expect(RSV).toContain('if (!paymentDateValidation.valid)');
      // CP-FIN-003: el contrato se REFUERZA — además de la fecha, el lote de
      // componentes debe ser válido (importes > 0 y tasa > 1 para divisa).
      expect(RSV).toContain('disabled={submitting || !paymentDateValidation.valid || !rowsValid}');
    });

    it('OperationDatePicker presente con tope HOY', () => {
      expect(RSV).toContain('const maxPaymentDate = todayBusinessDay()');
      expect(RSV).toMatch(/<OperationDatePicker[^>]*label="Fecha del pago"/);
    });

    it('el DELETE del historial envía Authorization', () => {
      const delBlock = RSV.slice(
        RSV.indexOf('fetch(`/api/payments/${p.id}`, {'),
        RSV.indexOf('fetch(`/api/payments/${p.id}`, {') + 400
      );
      expect(delBlock).toMatch(/Authorization: `Bearer \$\{authToken\}`/);
    });

    it('handleRecalculate (distribute, withAuth) usa authHeaders', () => {
      const block = RSV.slice(
        RSV.indexOf("fetch('/api/received-services/distribute', {"),
        RSV.indexOf("fetch('/api/received-services/distribute', {") + 300
      );
      expect(block).toContain('headers: authHeaders');
    });
  });

  describe('ReceptionDetailsModal (recepciones)', () => {
    // ADNEGOCIO-ARCH-RECEPCIONES-PILOT-001: el modal migró TODAS sus llamadas
    // a apiFetch, que garantiza Authorization Bearer desde la sesión (ver
    // contrato de api-fetch). El contrato estático del modal ahora exige:
    // cero fetch crudo con auth manual y presencia de apiFetch en cada ruta.

    it('el GET del historial usa apiFetch con store_id obligatorio', () => {
      expect(RDM).toContain(
        'apiFetch<any>('
      );
      expect(RDM).toContain(
        '`/api/payments?ref_type=receipt&ref_id=${receiptId}&store_id=${storeId}`'
      );
      // Sin fetch crudo residual: toda llamada a la API pasa por apiFetch.
      const rawFetches = RDM.match(/await fetch\(/g) || [];
      expect(rawFetches.length).toBe(0);
    });

    it('el POST del pago usa apiFetch y envía payment_date + idempotencia', () => {
      expect(RDM).toContain("apiFetch('/api/payments', {");
      expect(RDM).toContain('payment_date: formatOperationDateForRPC(paymentDate)');
      // CP-LOG-UNIFICATION-001 (§3.1): idempotencia ESTABLE por fingerprint del
      // lote (patrón ADN-009 §8, helper compartida payRowsFingerprint) — la
      // clave NO se regenera por envío: un reintento es REPLAY, no duplicado.
      expect(RDM).toContain('idempotency_key: payAttemptKeyRef.current');
      expect(RDM).toContain('payRowsFingerprint(payRows)');
    });

    it('la fecha del pago se valida antes de enviar y bloquea el botón', () => {
      expect(RDM).toContain('const paymentDateValidation = useOperationDateValidation(');
      expect(RDM).toContain('if (!paymentDateValidation.valid)');
      // CP-FIN-003: mismo refuerzo en recepciones (PaymentRowsEditor).
      expect(RDM).toContain('disabled={submitting || !paymentDateValidation.valid || !rowsValid}');
    });

    it('OperationDatePicker presente con tope HOY', () => {
      expect(RDM).toContain('const maxPaymentDate = todayBusinessDay()');
      expect(RDM).toMatch(/<OperationDatePicker[^>]*label="Fecha del pago"/);
    });

    it('el DELETE/anulación del historial usa apiFetch', () => {
      expect(RDM).toContain('apiFetch<{ message?: string }>(`/api/payments/${p.id}`, {');
    });

    it('creación rápida, recálculo y vínculos de servicios usan apiFetch', () => {
      expect(RDM).toContain("apiFetch('/api/received-services', {");
      expect(RDM).toContain("apiFetch('/api/received-services/distribute', {");
      expect(RDM).toContain("apiFetch('/api/received-services/links', {");
    });
  });
});
