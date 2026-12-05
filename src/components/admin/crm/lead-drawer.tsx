'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { Loader2, Inbox, PauseCircle, PlayCircle, XCircle, ExternalLink, Star, Video, Flag } from 'lucide-react';
import { slotLabel } from '@/lib/vivi-agenda/slots';
import type { TimelineItem } from '@/lib/prospecting/pipeline';

interface LeadDetail {
  lead: {
    id: string; business_name: string; status: string; source: string | null; category: string | null; subcategory: string | null;
    municipality: string | null; phone_e164: string | null; website: string | null; google_maps_url: string | null; rating: number | null;
    notes: string | null; vivi_paused_at: string | null; vivi_pause_reason: string | null; next_action_at: string | null;
    claimed_at: string | null; created_at: string;
  };
  meetings: { starts_at: string; status: string; meet_url: string | null }[];
  conversationId: string | null;
  timeline: TimelineItem[];
}

const fmt = (iso: string) => new Date(iso).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Mexico_City' });

const WHO_STYLE: Record<string, string> = {
  Vivi: 'bg-violet-50 dark:bg-violet-950/40',
  Equipo: 'bg-sky-50 dark:bg-sky-950/40',
  Recordatorio: 'bg-amber-50 dark:bg-amber-950/40',
};

/** Ficha lateral del lead: datos, juntas, notas, acciones y su historial completo */
export function LeadDrawer({ leadId, onClose, onChanged }: { leadId: string | null; onClose: () => void; onChanged?: () => void }) {
  const { toast } = useToast();
  const [detail, setDetail] = useState<LeadDetail | null>(null);
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback((id: string) => {
    return fetch(`/api/admin/leads/${id}`, { cache: 'no-store' })
      .then(r => r.json())
      .then(j => {
        if (!j.data) throw new Error(j.error || 'No se pudo cargar el lead');
        setDetail(j.data);
        setNotes(j.data.lead.notes || '');
      })
      .catch(e => toast({ title: 'Error', description: (e as Error).message, variant: 'destructive' }));
  }, [toast]);

  useEffect(() => {
    if (leadId) load(leadId);
  }, [leadId, load]);

  const close = () => { setDetail(null); onClose(); };

  const act = async (key: string, run: () => Promise<Response>, ok: string) => {
    if (!leadId) return;
    setBusy(key);
    try {
      const res = await run();
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Error');
      toast({ title: ok });
      await load(leadId);
      onChanged?.();
    } catch (e) {
      toast({ title: 'Error', description: (e as Error).message, variant: 'destructive' });
    } finally {
      setBusy(null);
    }
  };

  const patch = (body: Record<string, unknown>) => fetch(`/api/admin/leads/${leadId}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const outreach = (action: string) => fetch(`/api/admin/leads/${leadId}/outreach`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }),
  });

  const l = detail?.lead;
  const closed = l && ['lost', 'opted_out', 'discarded'].includes(l.status);
  const upcoming = detail?.meetings.filter(m => m.status === 'scheduled' && new Date(m.starts_at) > new Date()) ?? [];

  return (
    <Sheet open={!!leadId} onOpenChange={open => { if (!open) close(); }}>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-xl">
        {!detail || !l ? (
          <div className="flex h-full items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
        ) : (
          <div className="space-y-5">
            <SheetHeader className="space-y-1 text-left">
              <SheetTitle className="pr-6">{l.business_name}</SheetTitle>
              <SheetDescription>
                {[l.subcategory || l.category, l.municipality].filter(Boolean).join(' · ') || 'Sin categoria'}
                {l.rating ? <> · <Star className="inline h-3 w-3" /> {l.rating}</> : null}
              </SheetDescription>
              <div className="flex flex-wrap gap-1.5 pt-1">
                <Badge variant="outline">{l.status}</Badge>
                {l.source === 'whatsapp_inbound' && <Badge className="bg-sky-100 text-sky-800" variant="secondary">Escribio por su cuenta</Badge>}
                {l.vivi_paused_at && <Badge className="bg-red-100 text-red-800" variant="secondary">Vivi pausada{l.vivi_pause_reason ? `: ${l.vivi_pause_reason}` : ''}</Badge>}
                {l.next_action_at && new Date(l.next_action_at) > new Date() && <Badge variant="secondary">Proxima accion: {fmt(l.next_action_at)}</Badge>}
              </div>
            </SheetHeader>

            <div className="flex flex-wrap gap-2">
              {detail.conversationId && (
                <Button asChild size="sm">
                  <Link href={`/dashboard/inbox?c=${detail.conversationId}`}><Inbox className="mr-1.5 h-4 w-4" />Contestar en Inbox</Link>
                </Button>
              )}
              <Button size="sm" variant="outline" disabled={!!busy}
                onClick={() => act('vivi', () => outreach(l.vivi_paused_at ? 'vivi_resume' : 'vivi_pause'), l.vivi_paused_at ? 'Vivi reactivada' : 'Vivi pausada')}>
                {busy === 'vivi' ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : l.vivi_paused_at ? <PlayCircle className="mr-1.5 h-4 w-4" /> : <PauseCircle className="mr-1.5 h-4 w-4" />}
                {l.vivi_paused_at ? 'Reactivar Vivi' : 'Pausar Vivi'}
              </Button>
              {!closed && !l.claimed_at && (
                <Button size="sm" variant="outline" disabled={!!busy}
                  onClick={() => { if (confirm(`¿Marcar "${l.business_name}" como perdido? Ya no recibira recordatorios.`)) act('lost', () => patch({ status: 'lost' }), 'Marcado como perdido'); }}>
                  {busy === 'lost' ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <XCircle className="mr-1.5 h-4 w-4" />}
                  Marcar perdido
                </Button>
              )}
              {l.google_maps_url && (
                <Button asChild size="sm" variant="ghost"><a href={l.google_maps_url} target="_blank" rel="noopener noreferrer"><ExternalLink className="mr-1.5 h-4 w-4" />Google Maps</a></Button>
              )}
              {l.website && (
                <Button asChild size="sm" variant="ghost"><a href={l.website} target="_blank" rel="noopener noreferrer"><ExternalLink className="mr-1.5 h-4 w-4" />Web</a></Button>
              )}
            </div>

            {upcoming.length > 0 && (
              <div className="rounded-lg border p-3 text-sm">
                {upcoming.map(m => (
                  <div key={m.starts_at} className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2"><Video className="h-4 w-4 text-deep-purple" />Junta el {slotLabel(m.starts_at)} (CDMX)</span>
                    {m.meet_url && <a className="text-xs underline" href={m.meet_url} target="_blank" rel="noopener noreferrer">Meet</a>}
                  </div>
                ))}
              </div>
            )}

            <div className="space-y-2">
              <p className="text-sm font-medium">Notas del equipo</p>
              <Textarea value={notes} onChange={e => setNotes(e.target.value)} rows={3} maxLength={2000} placeholder="Lo que hay que saber de este lead" />
              <Button size="sm" variant="outline" disabled={busy === 'notes' || notes === (l.notes || '')}
                onClick={() => act('notes', () => patch({ notes: notes.trim() || null }), 'Notas guardadas')}>
                {busy === 'notes' && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}Guardar notas
              </Button>
            </div>

            <div className="space-y-2">
              <p className="text-sm font-medium">Historial</p>
              {detail.timeline.length === 0 && <p className="text-sm text-muted-foreground">Sin mensajes todavia.</p>}
              <ol className="space-y-2">
                {detail.timeline.map((t, i) => (
                  <li key={i}>
                    {t.kind === 'milestone' || t.kind === 'meeting' ? (
                      <div className="flex items-center gap-2 text-xs text-muted-foreground">
                        {t.kind === 'meeting' ? <Video className="h-3.5 w-3.5" /> : <Flag className="h-3.5 w-3.5" />}
                        <span>
                          {t.kind === 'meeting'
                            ? `Agendo junta para el ${slotLabel(t.text)}${t.who === 'cancelled' ? ' (cancelada)' : ''}`
                            : t.text}
                          {' · '}{fmt(t.at)}
                        </span>
                      </div>
                    ) : (
                      <div className={`rounded-lg p-2 text-sm ${t.kind === 'inbound' ? 'mr-8 bg-muted' : `ml-8 ${WHO_STYLE[t.who || ''] ?? 'bg-emerald-50 dark:bg-emerald-950/40'}`}`}>
                        {t.kind === 'outbound' && <div className="mb-0.5 text-[11px] font-medium text-muted-foreground">{t.who}</div>}
                        <div className="whitespace-pre-wrap break-words">{t.text}</div>
                        <div className="mt-1 text-[11px] text-muted-foreground">
                          {fmt(t.at)}{t.failed && <span className="text-red-600"> · no se entrego</span>}
                        </div>
                      </div>
                    )}
                  </li>
                ))}
              </ol>
            </div>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
