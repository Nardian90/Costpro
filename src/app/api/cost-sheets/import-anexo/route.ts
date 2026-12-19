import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withAuth } from '@/lib/auth-middleware';
import { validateOrigin } from '@/lib/csrf';
import Papa from 'papaparse';
import { createWorkbook } from '@/lib/export/lazy-excel';
import { rateLimit } from '@/lib/rate-limit';
import { withTracing } from '@/lib/observability';


const handler = withAuth(async (req, session) => {

  try {
    // Rate limiting
    // F10: clave por usuario autenticado (XFF es rotatable por el cliente)
    const clientId = session.user.id;
    const { allowed, remaining, resetAt } = await rateLimit(`cost-sheets-import-anexo:${clientId}`, { windowMs: 60_000, maxRequests: 30 });

    if (!allowed) {
      return new Response(JSON.stringify({ error: 'Too many requests. Please try again later.' }), {
        status: 429,
        headers: {
          'Content-Type': 'application/json',
          'X-RateLimit-Remaining': '0',
          'X-RateLimit-Reset': resetAt.toISOString(),
          'Retry-After': String(Math.ceil((resetAt.getTime() - Date.now()) / 1000)),
        },
      });
    }

    // FIX DEFECT-004 (FASE E2E-80): un body no-multipart (p.ej. JSON) hacía
    // throw a req.formData() → 500. Un request malformado debe ser 400.
    let formData: FormData;
    try {
      formData = await req.formData();
    } catch {
      return NextResponse.json({ ok: false, error: 'Se requiere multipart/form-data con file y anexoId' }, { status: 400 });
    }
    const file = formData.get('file') as File;
    const anexoId = formData.get('anexoId') as string;

    // REM-COSTPRO4-CI: contrato del form-data con Zod (file = File binario;
    // anexoId = string — la requeridad la aplica el check de abajo).
    const FormDataSchema = z.object({
      file: z.instanceof(File),
      anexoId: z.string(),
    });
    const parsedForm = FormDataSchema.safeParse({ file, anexoId });
    if (!parsedForm.success) {
      return NextResponse.json({ ok: false, error: 'File and anexoId are required' }, { status: 400 });
    }

    if (!file || !anexoId) {
      return NextResponse.json({ ok: false, error: 'File and anexoId are required' }, { status: 400 });
    }

    const buffer = await file.arrayBuffer();
    let data: any[] = [];

    if (file.name.endsWith('.csv')) {
      const text = new TextDecoder().decode(buffer);
      const result = Papa.parse(text, { header: true, dynamicTyping: true });
      data = result.data;
    } else if (file.name.endsWith('.xlsx') || file.name.endsWith('.xls')) {
      const XLSX = await createWorkbook();
      const workbook = XLSX.read(buffer, { type: 'array' });
      const firstSheetName = workbook.SheetNames[0];
      const worksheet = workbook.Sheets[firstSheetName];
      data = XLSX.utils.sheet_to_json(worksheet);
    } else {
        return NextResponse.json({ ok: false, error: 'Unsupported file format' }, { status: 400 });
    }

    // Normalization
    const rows = data.map((row: any) => ({
      classification: String(row.classification || row.Clasificación || ''),
      importe: parseFloat(row.importe || row.Importe || row.Total || row.total || 0),
      ...row
    })).filter(r => r.classification);

    const sumByClassification: Record<string, number> = {};
    rows.forEach(r => {
      sumByClassification[r.classification] = (sumByClassification[r.classification] || 0) + r.importe;
    });

    return NextResponse.json({
      ok: true,
      anexoId,
      summary: {
        rowCount: rows.length,
        sumByClassification,
        totalImporte: rows.reduce((acc, r) => acc + r.importe, 0)
      },
      rows
    });
  } catch (error: unknown) {
    return NextResponse.json({ ok: false, error: (process.env.NODE_ENV !== 'production' || !!process.env.VITEST) ? (error instanceof Error ? error.message : String(error)) : 'Error interno del servidor' }, { status: 500 });
  }

});

async function postHandler(req: NextRequest) {
    if (!validateOrigin(req)) { return NextResponse.json({ error: "INVALID_ORIGIN" }, { status: 403 }); }
  return handler(req);
}

export const POST = withTracing(postHandler, 'POST /api/cost-sheets/import-anexo');
