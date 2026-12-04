import { NextResponse } from 'next/server';
import { requireRole, isAuthError } from '@/lib/auth/api-auth';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { InboxSendSchema, validateBody } from '@/lib/validations/api-schemas';
import { sendKapsoText, sendKapsoTemplate } from '@/lib/kapso';
import { isTemplateApproved } from '@/lib/kapso-templates';
import { logEvent, pauseVivi } from '@/lib/prospecting/outreach-runner';
import { outreachSendEnabled } from '@/lib/prospecting/outreach';
import { windowOpen } from '@/lib/wa-inbox';

type RouteContext = { params: Promise<{ id: string }> };

/**
 * POST /api/admin/inbox/[id]/messages — contestar desde el inbox.
 * { text } solo con la ventana de 24 h abierta; si no, { template }.
 * Si el contacto es un lead, se pausa a Vivi para no encimarse.
 */
export async function POST(request: Request, { params }: RouteContext) {
  const auth = await requireRole(['admin']);
  if (isAuthError(auth)) return auth;
  const { id } = await params;
  const { data: body, error: validationError } = await validateBody(request, InboxSendSchema);
  if (validationError || !body) return NextResponse.json({ error: validationError }, { status: 400 });
  if (!outreachSendEnabled()) return NextResponse.json({ error: 'El envio por WhatsApp esta apagado (OUTREACH_SEND_ENABLED)' }, { status: 409 });

  const supabase = createAdminSupabaseClient();
  const { data: conv } = await supabase.from('wa_conversations')
    .select('id, phone_e164, lead_id, last_inbound_at, assigned_to').eq('id', id).maybeSingle();
  if (!conv) return NextResponse.json({ error: 'Conversacion no encontrada' }, { status: 404 });

  if (conv.lead_id) {
    const { data: lead } = await supabase.from('provider_leads').select('opt_out_at').eq('id', conv.lead_id).maybeSingle();
    if (lead?.opt_out_at) return NextResponse.json({ error: 'Este contacto pidio no recibir mensajes' }, { status: 409 });
  }

  const meta = { source: 'admin', sentBy: auth.user.id };
  let res;
  let logBody: string;
  if ('text' in body) {
    if (!windowOpen(conv.last_inbound_at)) {
      return NextResponse.json({ error: 'La ventana de 24 h esta cerrada: usa una plantilla aprobada' }, { status: 409 });
    }
    res = await sendKapsoText(conv.phone_e164, body.text, meta);
    logBody = body.text;
  } else {
    const t = body.template;
    if (!(await isTemplateApproved(t.name, t.language))) {
      return NextResponse.json({ error: 'Esa plantilla aun no esta aprobada por Meta' }, { status: 409 });
    }
    const tpl = { name: t.name, language: t.language, params: Object.entries(t.params).map(([name, value]) => ({ name, value })) };
    res = await sendKapsoTemplate(conv.phone_e164, tpl, meta);
    logBody = `[${t.name}] ${tpl.params.map(p => `${p.name}=${p.value}`).join(' ')}`.trim();
  }

  if (conv.lead_id) {
    // Historial de prospeccion y contexto de Vivi
    await logEvent(supabase, {
      lead_id: conv.lead_id, direction: 'outbound', template_name: 'admin_reply', body: logBody,
      wa_message_id: res.messageId, status: res.ok ? 'sent' : 'failed', error: res.error,
    });
    if (res.ok) {
      const { data: lead } = await supabase.from('provider_leads').select('vivi_paused_at').eq('id', conv.lead_id).maybeSingle();
      if (lead && !lead.vivi_paused_at) await pauseVivi(supabase, conv.lead_id, 'Contesto un admin desde el inbox');
    }
  }
  if (res.ok && !conv.assigned_to) {
    await supabase.from('wa_conversations').update({ assigned_to: auth.user.id }).eq('id', id);
  }

  if (!res.ok) return NextResponse.json({ error: `WhatsApp no acepto el mensaje: ${res.error}` }, { status: 502 });
  return NextResponse.json({ ok: true, messageId: res.messageId });
}
