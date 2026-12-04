'use client';

import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { CalendarClock, Loader2, Video, Unplug, CheckCircle2, AlertTriangle } from 'lucide-react';
import { slotLabel } from '@/lib/vivi-agenda/slots';

interface Meeting {
  id: string;
  business_name: string | null;
  phone_e164: string;
  starts_at: string;
  ends_at: string;
  meet_url: string | null;
  status: string;
}
interface AgendaState {
  configured: boolean;
  connection: { google_email: string; connected_at: string } | null;
  meetings: Meeting[];
}

const ERRORS: Record<string, string> = {
  config: 'Faltan las credenciales de Google en Vercel (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_TOKEN_ENCRYPTION_KEY).',
  denied: 'Google no dio el permiso. Inténtalo de nuevo y acepta el acceso al calendario.',
  state: 'La conexión expiró. Vuelve a dar clic en Conectar.',
  exchange: 'Google no devolvió el permiso completo. Intenta de nuevo; si sigue, quita el acceso a Vivelo en tu cuenta de Google y reconecta.',
};

export default function AgendaPage() {
  const params = useSearchParams();
  const [data, setData] = useState<AgendaState | null>(null);
  const [busy, setBusy] = useState(false);

  const fetchState = useCallback(() => fetch('/api/admin/agenda', { cache: 'no-store' })
    .then(r => r.json()).then(setData).catch(() => setData(null)), []);

  useEffect(() => { fetchState(); }, [fetchState]);

  const disconnect = async () => {
    if (!confirm('¿Desconectar el calendario? Vivi dejará de agendar juntas.')) return;
    setBusy(true);
    await fetch('/api/admin/agenda', { method: 'DELETE' });
    await fetchState();
    setBusy(false);
  };

  const error = params.get('error');
  const upcoming = (data?.meetings ?? []).filter(m => m.status === 'scheduled');

  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold"><CalendarClock className="h-6 w-6" /> Agenda de Vivi</h1>
        <p className="text-sm text-muted-foreground">
          Vivi ofrece videollamadas de 30 min (Google Meet) a los proveedores que piden hablar con alguien o se atoran,
          de lunes a viernes de 10:00 a 18:00, y las agenda en este calendario.
        </p>
      </div>

      {error && <p className="flex items-start gap-2 rounded-md bg-red-50 p-3 text-sm text-red-700"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{ERRORS[error] ?? 'No se pudo conectar.'}</p>}
      {params.get('connected') && <p className="flex items-center gap-2 rounded-md bg-green-50 p-3 text-sm text-green-800"><CheckCircle2 className="h-4 w-4" />Calendario conectado. Vivi ya puede agendar.</p>}

      <Card>
        <CardHeader><CardTitle className="text-base">Calendario de Google</CardTitle></CardHeader>
        <CardContent>
          {!data ? <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /> : data.connection ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-medium">{data.connection.google_email}</p>
                <p className="text-xs text-muted-foreground">Conectado el {new Date(data.connection.connected_at).toLocaleString('es-MX')}</p>
              </div>
              <Button variant="outline" size="sm" onClick={disconnect} disabled={busy}><Unplug className="mr-2 h-4 w-4" />Desconectar</Button>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">
                Sin calendario conectado: si un proveedor pide hablar con alguien, Vivi pasa la conversación al equipo como siempre.
                Inicia sesión en Google con admin@solovivelo.com antes de conectar.
              </p>
              <Button asChild disabled={!data.configured}><a href="/api/admin/agenda/connect">Conectar Google Calendar</a></Button>
              {!data.configured && <p className="text-xs text-amber-700">{ERRORS.config}</p>}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">Próximas juntas</CardTitle></CardHeader>
        <CardContent className="space-y-2">
          {!upcoming.length && <p className="text-sm text-muted-foreground">Todavía no hay juntas agendadas por Vivi.</p>}
          {upcoming.map(m => (
            <div key={m.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3">
              <div>
                <p className="font-medium">{m.business_name ?? m.phone_e164}</p>
                <p className="text-sm text-muted-foreground">{slotLabel(m.starts_at)} · {m.phone_e164}</p>
              </div>
              <div className="flex items-center gap-2">
                {new Date(m.ends_at) < new Date() && <Badge variant="secondary">Pasada</Badge>}
                {m.meet_url && <Button asChild size="sm" variant="outline"><a href={m.meet_url} target="_blank" rel="noreferrer"><Video className="mr-2 h-4 w-4" />Meet</a></Button>}
              </div>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
