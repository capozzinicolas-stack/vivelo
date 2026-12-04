import { NextResponse } from 'next/server';
import { requireRole, isAuthError } from '@/lib/auth/api-auth';
import { listTemplateDetails } from '@/lib/kapso-templates';
import { WA_TEMPLATE_USAGE } from '@/lib/wa-template-usage';

/** GET /api/admin/whatsapp/templates — espejo de las plantillas de Meta (via Kapso) */
export async function GET() {
  const auth = await requireRole(['admin']);
  if (isAuthError(auth)) return auth;
  try {
    const templates = await listTemplateDetails();
    return NextResponse.json({
      data: templates.map(t => ({ ...t, usage: WA_TEMPLATE_USAGE[t.name] ?? null })),
      fetchedAt: new Date().toISOString(),
      mock: !process.env.KAPSO_API_KEY?.trim(),
    });
  } catch (err) {
    console.error('[Admin Templates]', err);
    return NextResponse.json({ error: 'No se pudo leer la lista de plantillas de Kapso' }, { status: 502 });
  }
}
