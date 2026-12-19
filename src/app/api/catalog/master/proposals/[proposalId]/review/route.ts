import { NextRequest, NextResponse } from 'next/server';
import { withAuth, withStoreAccess, AuthenticatedSession } from '@/lib/auth-middleware';
import { withTracing } from '@/lib/observability';
import { rateLimit } from '@/lib/rate-limit';
import { withSecurity } from '@/lib/with-security';
// ADNEGOCIO-ARCH-INVENTORY-PILOT-007 — puerta del Catálogo (maestro)
import { maestroCtx, reviewMasterProposal } from '@/server/productos/maestro';
import { reviewMasterProposalSchema } from '@/server/productos/contracts';
import { productosErrorResponse } from '@/server/productos/http';
import { uuidLoose } from '@/validation/api-schemas';

/**
 * POST /api/catalog/master/proposals/[proposalId]/review — Body: { decision, note? }
 * Misma RPC review_master_proposal (gobernador; aprobar aplica los cambios).
 */
async function postHandler(
  request: NextRequest,
  session: AuthenticatedSession,
  proposalId: string,
) {
  try {
    const parsedId = uuidLoose.safeParse(proposalId);
    if (!parsedId.success) {
      return NextResponse.json({ error: 'proposalId inválido', code: 'ERR_VALIDATION' }, { status: 400 });
    }
    const clientId = session.user.id;
    const { allowed } = await rateLimit(`catalog-master-review:${clientId}`);
    if (!allowed) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    }

    const body = await request.json().catch(() => null);
    const parsed = reviewMasterProposalSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Parámetros inválidos', code: 'ERR_VALIDATION', details: parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`) },
        { status: 400 },
      );
    }
    const result = await reviewMasterProposal(maestroCtx(session), proposalId, parsed.data);
    return NextResponse.json(result);
  } catch (e) {
    return productosErrorResponse(e);
  }
}

type RouteContext = { params: Promise<{ proposalId: string }> };

export async function POST(req: NextRequest, ctx: RouteContext) {
  const { proposalId } = await ctx.params;
  return withTracing(
    withAuth(withSecurity((r: NextRequest, s: AuthenticatedSession) => postHandler(r, s, proposalId) as any) as any),
    'POST /api/catalog/master/proposals/[proposalId]/review',
  )(req);
}

export const dynamic = 'force-dynamic';
