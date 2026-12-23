import { NextRequest, NextResponse } from 'next/server';
import { withTracing } from '@/lib/observability';
import { getSupabaseAdminSafe as getSupabaseAdmin } from '@/lib/supabase-admin';
import { verifyWebhookSignature } from '@/lib/billing/stripe';
import { logger } from '@/lib/logger';

/**
 * Webhook de Stripe — reconciliación del tratamiento de errores de los
 * escritores de auditoría (ADNEGOCIO-R20-CLOSURE-001, 2026-12-23).
 *
 * Defectos corregidos (capa de aplicación, sin cambios de esquema/RLS/reglas):
 *   1. La lectura de idempotencia (`metadata->>stripe_event_id`) no comprobaba
 *      `error` — un fallo de la consulta de deduplicación era invisible.
 *   2. Los efectos de negocio (RPC `managed_update_tenant_plan` y el UPDATE de
 *      `tenants.stripe_customer_id`) no comprobaban `error` — un fallo de
 *      efecto terminaba en un 200 `{received: true}` de éxito falso.
 *   3. El INSERT de auditoría (`table_name='tenants'`, SIN `store_id`) no
 *      comprobaba `error` — bajo la política R-20 el CHECK
 *      `audit_logs_store_id_check` lo rechaza con 23514 de forma determinista
 *      mientras `tenants` no tenga clasificación GLOBAL aprobada por el
 *      propietario, y la pérdida era silenciosa.
 *
 * Semántica de respuesta:
 *   · Efecto de negocio fallido → 500 + logger.error. Stripe reintenta; los
 *     efectos son idempotentes (SET de plan/estado + SET de customer_id —
 *     ver 20260806000006_v2_15_6_managed_update_tenant_plan.sql:50-60), de
 *     modo que el reintento no duplica efectos de negocio, solo los reintenta.
 *   · Auditoría fallida (efectos ya aplicados y duraderos) → 200 con
 *     `audit_logged: false` + `warning` explícito + logger.error. NO se
 *     devuelve 500 porque: (a) el evento SÍ fue procesado — reportar fallo de
 *     procesamiento induciría a Stripe a reintentar; (b) el fallo de auditoría
 *     es determinista (23514 por clasificación pendiente) y el reintento no lo
 *     repara; (c) cada reintento re-ejecutaría el RPC y duplicaría filas en
 *     `user_audit_log` (auditoría propia del RPC). El fallo queda VISIBLE:
 *     log estructurado nivel error + campo explícito en la respuesta. Nada se
 *     oculta — la respuesta de éxito falso era la versión anterior.
 *
 * NO se clasifica `tenants` como GLOBAL (decisión exclusiva del propietario),
 * NO se inventa `store_id`, NO se amplía la whitelist y NO se añade ninguna
 * excepción de auditoría nueva.
 */

type WebhookEffectError = { step: string; error: unknown };

async function postHandler(req: NextRequest) {
  const body = await req.text();
  const signature = req.headers.get('stripe-signature') || '';

  const event = verifyWebhookSignature(body, signature);
  if (!event) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 400 });
  }

  const supabaseAdmin = getSupabaseAdmin();
  if (!supabaseAdmin) return NextResponse.json({ error: 'Server config error' }, { status: 500 });

  const eventId = event.id;

  // ── Idempotencia persistente (única: audit_logs.metadata->>stripe_event_id) ──
  // La consulta puede fallar; se registra y se continúa: re-procesar es seguro
  // porque los efectos de negocio son idempotentes (SET), y bloquear el
  // procesamiento por la auditoría de solo-lectura repetiría el defecto de
  // "la auditoría manda sobre el negocio".
  const { data: existingLog, error: dedupError } = await supabaseAdmin
    .from('audit_logs')
    .select('id')
    .filter('metadata->>stripe_event_id', 'eq', eventId)
    .limit(1);

  if (dedupError) {
    logger.warn('BILLING', 'WEBHOOK_DEDUP_CHECK_FAILED', {
      eventId,
      error: dedupError instanceof Error ? dedupError.message : String(dedupError),
    });
  }

  if (!dedupError && existingLog && existingLog.length > 0) {
    logger.info('BILLING', 'WEBHOOK_ALREADY_PROCESSED', { eventId });
    return NextResponse.json({ received: true, duplicate: true });
  }

  logger.info('BILLING', 'WEBHOOK_RECEIVED', { eventId, type: event.type });

  try {
    let effectError: WebhookEffectError | null = null;

    const failEffect = (step: string, error: unknown) => {
      if (!effectError) effectError = { step, error };
      logger.error('BILLING', 'WEBHOOK_EFFECT_FAILED', {
        eventId,
        step,
        error: error instanceof Error ? error.message : String(error),
      });
    };

    // .single() devuelve PGRST116 cuando NO hay filas (cliente de Stripe sin
    // tenant propio — p. ej. eventos de prueba): no es un fallo de efecto, se
    // omite como en el comportamiento original. Cualquier OTRO error de la
    // consulta sí es un fallo de efecto (500 → reintento seguro).
    const isNotFound = (e: unknown) =>
      !!e && ((e as { code?: string }).code === 'PGRST116' ||
        /multiple \(or no\) rows|no rows returned/i.test((e as { message?: string }).message ?? ''));

    // Guard auxiliar (rev. Codex P2 2ª ronda, 2026-12-23: «preserve profile-
    // plan sync when skipping the RPC»): el RPC también sincroniza el caché
    // profiles.plan (migración 20260806000006:57-60, solo perfiles no
    // borrados) y ese caché lo leen los endpoints de suscripción/cuota
    // (src/server/store-config/service.ts:159, Sidebar, vistas de usuarios).
    // El RPC solo puede omitirse si NINGÚN perfil activo del tenant está
    // desactualizado respecto al plan objetivo. Best-effort con dirección
    // segura: ante fallo de la consulta NO se omite (el RPC reconcilia).
    const profilesPlanInSync = async (tenantId: string, plan: string): Promise<boolean> => {
      const { data: stale, error } = await supabaseAdmin
        .from('profiles')
        .select('id')
        .eq('tenant_id', tenantId)
        .neq('plan', plan)
        .is('deleted_at', null)
        .limit(1);
      if (error) return false;
      return !(stale && stale.length > 0);
    };

    switch (event.type) {
      case 'checkout.session.completed': {
        const session = event.data.object;
        const tenantId = session.metadata?.tenant_id;
        const plan = session.metadata?.plan;
        const customerId = session.customer;
        if (tenantId && plan) {
          // Guard de idempotencia por estado (rev. Codex P2 2026-12-23: «evita
          // duplicar auditorías internas en reintentos parciales»). El RPC no
          // es idempotente en su conjunto: además de los SET de plan/estado,
          // inserta una fila TENANT_PLAN_UPDATED en user_audit_log en CADA
          // llamada. Si el RPC ya materializó el estado objetivo y un fallo
          // posterior (p. ej. el UPDATE de stripe_customer_id) provocó un 500
          // con reintento de Stripe, re-ejecutarlo duplicaría ese historial.
          // El guard es best-effort: ante cualquier fallo del lookup se
          // ejecuta el RPC (autoridad original del efecto).
          const { data: current } = await supabaseAdmin
            .from('tenants')
            .select('plan, subscription_status')
            .eq('id', tenantId)
            .single();
          const planAlreadyApplied =
            !!current && current.plan === plan && current.subscription_status === 'active'
            && (await profilesPlanInSync(tenantId, plan));
          // El UPDATE de customer_id solo procede con el efecto de plan
          // asentado (aplicado o ya materializado) — como en el flujo
          // original (`if (!rpcError && customerId)`).
          let planEffectSettled = false;
          if (planAlreadyApplied) {
            logger.info('BILLING', 'WEBHOOK_EFFECT_ALREADY_APPLIED', {
              eventId, step: 'managed_update_tenant_plan', tenant_id: tenantId,
            });
            planEffectSettled = true;
          } else {
            const { error: rpcError } = await supabaseAdmin.rpc('managed_update_tenant_plan', {
              p_tenant_id: tenantId, p_plan: plan, p_subscription_status: 'active', p_caller_id: null,
            });
            if (rpcError) failEffect('managed_update_tenant_plan', rpcError);
            else planEffectSettled = true;
          }
          if (planEffectSettled && customerId) {
            const { error: customerError } = await supabaseAdmin
              .from('tenants')
              .update({ stripe_customer_id: customerId })
              .eq('id', tenantId);
            if (customerError) failEffect('tenants.stripe_customer_id', customerError);
          }
        }
        break;
      }
      case 'customer.subscription.updated': {
        const subscription = event.data.object;
        const customerId = subscription.customer;
        const { data: tenant, error: lookupError } = await supabaseAdmin
          .from('tenants')
          .select('id, plan, subscription_status')
          .eq('stripe_customer_id', customerId)
          .single();
        if (lookupError && !isNotFound(lookupError)) {
          failEffect('tenants_lookup', lookupError);
        } else if (tenant) {
          const newStatus = subscription.status === 'active' ? 'active' : subscription.status === 'past_due' ? 'past_due' : 'cancelled';
          // Guard de idempotencia por estado (rev. Codex P2 2026-12-23): el
          // RPC re-insertaría una fila TENANT_PLAN_UPDATED en user_audit_log
          // aunque el estado ya esté materializado (reintento/repetición).
          if (tenant.subscription_status === newStatus && (await profilesPlanInSync(tenant.id, tenant.plan))) {
            logger.info('BILLING', 'WEBHOOK_EFFECT_ALREADY_APPLIED', {
              eventId, step: 'managed_update_tenant_plan', tenant_id: tenant.id,
            });
          } else {
            const { error: rpcError } = await supabaseAdmin.rpc('managed_update_tenant_plan', {
              p_tenant_id: tenant.id, p_plan: tenant.plan, p_subscription_status: newStatus, p_caller_id: null,
            });
            if (rpcError) failEffect('managed_update_tenant_plan', rpcError);
          }
        }
        break;
      }
      case 'customer.subscription.deleted': {
        const subscription = event.data.object;
        const { data: tenant, error: lookupError } = await supabaseAdmin
          .from('tenants')
          .select('id, plan, subscription_status')
          .eq('stripe_customer_id', subscription.customer)
          .single();
        if (lookupError && !isNotFound(lookupError)) {
          failEffect('tenants_lookup', lookupError);
        } else if (tenant) {
          // Guard de idempotencia por estado (rev. Codex P2 2026-12-23).
          if (tenant.plan === 'free' && tenant.subscription_status === 'cancelled'
            && (await profilesPlanInSync(tenant.id, 'free'))) {
            logger.info('BILLING', 'WEBHOOK_EFFECT_ALREADY_APPLIED', {
              eventId, step: 'managed_update_tenant_plan', tenant_id: tenant.id,
            });
          } else {
            const { error: rpcError } = await supabaseAdmin.rpc('managed_update_tenant_plan', {
              p_tenant_id: tenant.id, p_plan: 'free', p_subscription_status: 'cancelled', p_caller_id: null,
            });
            if (rpcError) failEffect('managed_update_tenant_plan', rpcError);
          }
        }
        break;
      }
      case 'invoice.paid': {
        const invoice = event.data.object;
        const { data: tenant, error: lookupError } = await supabaseAdmin
          .from('tenants')
          .select('id, plan, subscription_status')
          .eq('stripe_customer_id', invoice.customer)
          .single();
        if (lookupError && !isNotFound(lookupError)) {
          failEffect('tenants_lookup', lookupError);
        } else if (tenant) {
          // Guard de idempotencia por estado (rev. Codex P2 2026-12-23).
          if (tenant.subscription_status === 'active' && (await profilesPlanInSync(tenant.id, tenant.plan))) {
            logger.info('BILLING', 'WEBHOOK_EFFECT_ALREADY_APPLIED', {
              eventId, step: 'managed_update_tenant_plan', tenant_id: tenant.id,
            });
          } else {
            const { error: rpcError } = await supabaseAdmin.rpc('managed_update_tenant_plan', {
              p_tenant_id: tenant.id, p_plan: tenant.plan, p_subscription_status: 'active', p_caller_id: null,
            });
            if (rpcError) failEffect('managed_update_tenant_plan', rpcError);
          }
        }
        break;
      }
      default:
        logger.info('BILLING', 'WEBHOOK_EVENT_UNHANDLED', { type: event.type });
    }

    // Un fallo de efecto de negocio NO debe terminar en éxito falso: 500 para
    // que Stripe reintente (efectos idempotentes → sin duplicación de negocio).
    if (effectError) {
      return NextResponse.json({ error: 'Webhook processing failed' }, { status: 500 });
    }

    // ── Auditoría del evento (idempotencia persistente) ──
    // table_name='tenants' SIN store_id (evento a nivel organización; no se
    // inventa tienda). Bajo R-20 el CHECK rechaza con 23514 mientras el
    // propietario no clasifique `tenants`: el fallo se hace VISIBLE, no se
    // silencia ni se relaja la restricción.
    const { error: auditError } = await supabaseAdmin.from('audit_logs').insert({
      action: 'STRIPE_WEBHOOK',
      table_name: 'tenants',
      record_id: event.data?.object?.metadata?.tenant_id || 'unknown',
      metadata: { stripe_event_id: eventId, event_type: event.type, processed_at: new Date().toISOString() },
    });

    if (auditError) {
      logger.error('BILLING', 'AUDIT_LOG_WRITE_FAILED', {
        eventId,
        event_type: event.type,
        table_name: 'tenants',
        error: {
          code: (auditError as { code?: string }).code ?? null,
          message: (auditError as { message?: string }).message ?? String(auditError),
        },
      });
      // Éxito NO falso: el evento fue procesado y se reporta la pérdida de
      // auditoría de forma explícita (respuesta + log nivel error).
      return NextResponse.json({
        received: true,
        audit_logged: false,
        warning: 'audit_log_write_failed',
      });
    }

    return NextResponse.json({ received: true, audit_logged: true });
  } catch (err) {
    logger.error('BILLING', 'WEBHOOK_PROCESSING_FAILED', { eventId, error: err instanceof Error ? err.message : String(err) });
    return NextResponse.json({ error: 'Webhook processing failed' }, { status: 500 });
  }
}

export const POST = withTracing(postHandler as Parameters<typeof withTracing>[0], 'POST /api/billing/webhook');
