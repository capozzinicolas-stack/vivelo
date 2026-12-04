import { google } from 'googleapis';
import type { SupabaseClient } from '@supabase/supabase-js';
import { encryptToken, decryptToken } from '@/lib/google-calendar/encryption';
import type { BusyRange } from './slots';

/**
 * Calendario de Google de la cuenta admin (admin@solovivelo.com), donde Vivi
 * agenda juntas con proveedores. Es distinto de la sincronizacion de
 * calendarios de proveedores (src/lib/google-calendar), que sigue apagada.
 *
 * Env: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_TOKEN_ENCRYPTION_KEY.
 */

export const AGENDA_SCOPES = [
  'openid',
  'email',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.freebusy',
];

export function agendaConfigured(): boolean {
  const id = process.env.GOOGLE_CLIENT_ID;
  return !!id && id !== 'placeholder' && !!process.env.GOOGLE_CLIENT_SECRET && !!process.env.GOOGLE_TOKEN_ENCRYPTION_KEY;
}

function adminUrl(): string {
  return (process.env.ADMIN_APP_URL || 'https://admin.solovivelo.com').replace(/\/$/, '');
}

function oauthClient() {
  return new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    `${adminUrl()}/api/admin/agenda/callback`,
  );
}

export function agendaAuthUrl(state: string): string {
  return oauthClient().generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    scope: AGENDA_SCOPES,
    state,
  });
}

/** Cambia el codigo de Google por tokens y guarda el refresh token cifrado */
export async function storeAgendaConnection(supabase: SupabaseClient, code: string, adminId: string): Promise<string> {
  const client = oauthClient();
  const { tokens } = await client.getToken(code);
  if (!tokens.refresh_token) throw new Error('Google no devolvio refresh token');
  client.setCredentials(tokens);
  const { data } = await google.oauth2({ version: 'v2', auth: client }).userinfo.get();
  const email = data.email || 'desconocido';
  const { error } = await supabase.from('admin_calendar_connection').upsert({
    id: 1,
    google_email: email,
    refresh_token_encrypted: encryptToken(tokens.refresh_token),
    calendar_id: 'primary',
    connected_by: adminId,
    connected_at: new Date().toISOString(),
  });
  if (error) throw new Error(`No se pudo guardar la conexion: ${error.message}`);
  return email;
}

export interface AgendaConnection { google_email: string; calendar_id: string; connected_at: string }

export async function getAgendaConnection(supabase: SupabaseClient): Promise<AgendaConnection | null> {
  const { data } = await supabase.from('admin_calendar_connection')
    .select('google_email, calendar_id, connected_at').eq('id', 1).maybeSingle();
  return data ?? null;
}

async function authedCalendar(supabase: SupabaseClient) {
  if (!agendaConfigured()) return null;
  const { data } = await supabase.from('admin_calendar_connection')
    .select('refresh_token_encrypted, calendar_id').eq('id', 1).maybeSingle();
  if (!data) return null;
  const client = oauthClient();
  client.setCredentials({ refresh_token: decryptToken(data.refresh_token_encrypted) });
  return { cal: google.calendar({ version: 'v3', auth: client }), calendarId: data.calendar_id as string };
}

/** Rangos ocupados en el calendario admin; null si no esta conectado */
export async function agendaBusy(supabase: SupabaseClient, from: Date, to: Date): Promise<BusyRange[] | null> {
  const c = await authedCalendar(supabase);
  if (!c) return null;
  const { data } = await c.cal.freebusy.query({
    requestBody: { timeMin: from.toISOString(), timeMax: to.toISOString(), items: [{ id: c.calendarId }] },
  });
  const busy = data.calendars?.[c.calendarId]?.busy ?? [];
  return busy.filter(b => b.start && b.end).map(b => ({ start: b.start!, end: b.end! }));
}

/** Crea la junta con link de Google Meet */
export async function createAgendaMeeting(supabase: SupabaseClient, m: {
  start: string; end: string; summary: string; description: string; requestId: string;
  /** Correo del proveedor: Google le manda la invitacion */
  attendeeEmail?: string | null;
}): Promise<{ eventId: string; meetUrl: string | null }> {
  const c = await authedCalendar(supabase);
  if (!c) throw new Error('Calendario no conectado');
  const { data } = await c.cal.events.insert({
    calendarId: c.calendarId,
    conferenceDataVersion: 1,
    sendUpdates: m.attendeeEmail ? 'all' : 'none',
    requestBody: {
      attendees: m.attendeeEmail ? [{ email: m.attendeeEmail }] : undefined,
      summary: m.summary,
      description: m.description,
      start: { dateTime: m.start, timeZone: 'America/Mexico_City' },
      end: { dateTime: m.end, timeZone: 'America/Mexico_City' },
      conferenceData: { createRequest: { requestId: m.requestId, conferenceSolutionKey: { type: 'hangoutsMeet' } } },
      reminders: { useDefault: true },
    },
  });
  const meetUrl = data.hangoutLink
    ?? data.conferenceData?.entryPoints?.find(e => e.entryPointType === 'video')?.uri
    ?? null;
  return { eventId: data.id!, meetUrl };
}

export async function disconnectAgenda(supabase: SupabaseClient): Promise<void> {
  await supabase.from('admin_calendar_connection').delete().eq('id', 1);
}
