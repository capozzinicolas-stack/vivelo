import { Resend } from 'resend';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';

/**
 * Alertas operativas por email a los admins (sin servicio externo extra).
 *
 * Destinatarios: ALERT_EMAIL (separados por coma) si existe; si no, los emails
 * de los perfiles con role='admin'. Nunca lanza: una alerta fallida solo se
 * loguea, no rompe el flujo que la dispara.
 */

const EMAIL_FROM = process.env.EMAIL_FROM || 'Vivelo <noreply@solovivelo.com>';

async function alertRecipients(): Promise<string[]> {
  const fromEnv = (process.env.ALERT_EMAIL || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
  if (fromEnv.length > 0) return fromEnv;

  const supabase = createAdminSupabaseClient();
  const { data } = await supabase.from('profiles').select('email').eq('role', 'admin');
  return (data || []).map(p => p.email).filter((e): e is string => !!e);
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}

export async function alertAdmins(subject: string, lines: string[]): Promise<void> {
  const fullSubject = `[Vivelo alerta] ${subject}`;
  console.error(`[Alert] ${subject}\n${lines.join('\n')}`);

  if (!process.env.RESEND_API_KEY) return;
  try {
    const to = await alertRecipients();
    if (to.length === 0) {
      console.warn('[Alert] Sin destinatarios (ALERT_EMAIL vacio y sin admins)');
      return;
    }
    const resend = new Resend(process.env.RESEND_API_KEY);
    const html =
      `<h2 style="color:#43276c">${escapeHtml(subject)}</h2>` +
      `<ul>${lines.map(l => `<li>${escapeHtml(l)}</li>`).join('')}</ul>` +
      `<p style="color:#888;font-size:12px">Revisa logs en Vercel y el admin portal.</p>`;
    const { error } = await resend.emails.send({ from: EMAIL_FROM, to, subject: fullSubject, html });
    if (error) console.error('[Alert] Resend fallo:', error.message);
  } catch (err) {
    console.error('[Alert] No se pudo enviar la alerta:', err);
  }
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
