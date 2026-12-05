'use client';

import { useEffect, useState } from 'react';
import { useToast } from '@/hooks/use-toast';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { PaginationControls } from '@/components/ui/pagination-controls';
import { ExportButton } from '@/components/ui/export-button';
import type { ExportColumn } from '@/lib/export';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Loader2, Search, MapPin, ExternalLink, Instagram, AlertTriangle, Radar, Link2, Send, MessageCircle, PauseCircle } from 'lucide-react';
import { ProspectingFunnel } from '@/components/admin/prospecting-funnel';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { LeadPipeline } from '@/components/admin/crm/lead-pipeline';
import { LeadDrawer } from '@/components/admin/crm/lead-drawer';
import { isRecoveryEvent } from '@/lib/prospecting/recovery';
import type { ProviderLead, LeadSourcingRun, LeadStatus, LeadOutreachEvent } from '@/types/database';

const STATUS_CONFIG: Record<LeadStatus, { label: string; className: string }> = {
  new: { label: 'Nuevo', className: 'bg-gray-100 text-gray-800' },
  qualified: { label: 'Calificado', className: 'bg-blue-100 text-blue-800' },
  contacted: { label: 'Contactado', className: 'bg-indigo-100 text-indigo-800' },
  replied: { label: 'Respondio', className: 'bg-purple-100 text-purple-800' },
  meeting: { label: 'Junta', className: 'bg-amber-100 text-amber-800' },
  registered: { label: 'Registrado', className: 'bg-emerald-100 text-emerald-800' },
  service_published: { label: 'Servicio publicado', className: 'bg-green-100 text-green-800' },
  first_sale: { label: 'Primera venta', className: 'bg-green-200 text-green-900' },
  lost: { label: 'Perdido', className: 'bg-red-100 text-red-800' },
  opted_out: { label: 'Pidio baja', className: 'bg-red-200 text-red-900' },
  discarded: { label: 'Descartado', className: 'bg-zinc-200 text-zinc-700' },
};
const STATUS_ORDER = Object.keys(STATUS_CONFIG) as LeadStatus[];

const CATEGORY_LABELS: Record<string, string> = {
  FOOD_DRINKS: 'Alimentos y Bebidas',
  DECORATION: 'Decoracion',
  FURNITURE: 'Mobiliario',
  STAFF: 'Staff',
  AUDIO: 'Audio',
  PHOTO_VIDEO: 'Foto y Video',
  BEAUTY: 'Belleza',
};

interface Target { key: string; category: string; subcategory: string; term: string; weight: number }

interface LeadsPayload {
  data: ProviderLead[];
  total: number;
  pageSize: number;
  statusCounts: Record<string, number>;
  categoryCounts: Record<string, { total: number; qualified: number }>;
  recentRuns: LeadSourcingRun[];
  usage: { requestsToday: number; requestsMonth: number; dailyCap: number };
  config: {
    keyConfigured: boolean;
    enabled: boolean;
    scoreThreshold: number;
    targets: Target[];
    areas: { municipality: string; zone: string }[];
    outreach: { sendEnabled: boolean; templateSet: 'v1' | 'v2'; dailyCap: number; kapsoConfigured: boolean; webhookConfigured: boolean };
  };
}

const shortDate = (iso: string) => new Date(iso).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' });

/** Resumen corto del estado de la cadencia de WhatsApp de un lead */
function outreachLabel(lead: ProviderLead): { text: string; className: string } {
  if (lead.opt_out_at) return { text: 'Pidio baja', className: 'text-red-700' };
  if (lead.last_inbound_at) return { text: `Respondio ${shortDate(lead.last_inbound_at)}`, className: 'text-purple-700 font-medium' };
  if (!lead.outreach_approved_at) return { text: 'Sin aprobar', className: 'text-muted-foreground' };
  if (lead.outreach_step === 0) return { text: 'En cola', className: 'text-amber-700' };
  const next = lead.next_action_at ? ` · sigue ${shortDate(lead.next_action_at)}` : '';
  return { text: `Msg ${lead.outreach_step}/3${next}`, className: 'text-indigo-700' };
}

const selectClass = 'h-9 rounded-md border border-input bg-background px-3 text-sm';

const exportColumns: ExportColumn[] = [
  { header: 'Negocio', accessor: 'business_name' },
  { header: 'Categoria', accessor: (r: ProviderLead) => r.category || '' },
  { header: 'Subcategoria', accessor: (r: ProviderLead) => r.subcategory || '' },
  { header: 'Municipio', accessor: (r: ProviderLead) => r.municipality || '' },
  { header: 'Telefono', accessor: (r: ProviderLead) => r.phone_e164 || '' },
  { header: 'Web', accessor: (r: ProviderLead) => r.website || '' },
  { header: 'Instagram', accessor: (r: ProviderLead) => r.instagram || '' },
  { header: 'Rating', accessor: (r: ProviderLead) => r.rating ?? '' },
  { header: 'Resenas', accessor: (r: ProviderLead) => r.reviews_count ?? '' },
  { header: 'Score', accessor: 'score' },
  { header: 'Status', accessor: (r: ProviderLead) => STATUS_CONFIG[r.status]?.label || r.status },
  { header: 'Google Maps', accessor: (r: ProviderLead) => r.google_maps_url || '' },
];

export default function AdminProspeccionPage() {
  const { toast } = useToast();
  const [tab, setTab] = useState('pipeline');
  const [openLeadId, setOpenLeadId] = useState<string | null>(null);
  const [crmReload, setCrmReload] = useState(0);
  const [statusFilter, setStatusFilter] = useState<string>('qualified');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [zoneFilter, setZoneFilter] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [reloadToken, setReloadToken] = useState(0);
  const [loaded, setLoaded] = useState<{ key: string; payload: LeadsPayload | null }>({ key: '', payload: null });

  const [searchTarget, setSearchTarget] = useState('');
  const [searchArea, setSearchArea] = useState('');
  const [running, setRunning] = useState(false);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [historyLead, setHistoryLead] = useState<ProviderLead | null>(null);
  const [history, setHistory] = useState<LeadOutreachEvent[] | null>(null);

  const params = new URLSearchParams();
  if (statusFilter) params.set('status', statusFilter);
  if (categoryFilter) params.set('category', categoryFilter);
  if (zoneFilter) params.set('zone', zoneFilter);
  if (search) params.set('q', search);
  params.set('page', String(page));
  const requestKey = `${params.toString()}#${reloadToken}`;

  useEffect(() => {
    let cancelled = false;
    const qs = requestKey.split('#')[0];
    fetch(`/api/admin/leads?${qs}`)
      .then(async res => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Error al cargar');
        return json as LeadsPayload;
      })
      .then(payload => { if (!cancelled) setLoaded({ key: requestKey, payload }); })
      .catch(err => {
        if (cancelled) return;
        setLoaded(prev => ({ key: requestKey, payload: prev.payload }));
        toast({ title: 'Error', description: err.message, variant: 'destructive' });
      });
    return () => { cancelled = true; };
  }, [requestKey, toast]);

  const loading = loaded.key !== requestKey;
  const payload = loaded.payload;
  const reload = () => setReloadToken(t => t + 1);
  const resetPage = <T,>(setter: (v: T) => void) => (v: T) => { setter(v); setPage(1); };

  const runSearch = async () => {
    if (!searchTarget || !searchArea) return;
    setRunning(true);
    try {
      const res = await fetch('/api/admin/leads/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetKey: searchTarget, municipality: searchArea }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Error en la busqueda');
      const s = json.summary;
      toast({
        title: 'Busqueda lista',
        description: `${s.results} resultados · ${s.newLeads} nuevos (${s.qualified} calificados) · ${s.duplicates} duplicados`,
      });
      reload();
    } catch (err) {
      toast({ title: 'Error', description: (err as Error).message, variant: 'destructive' });
    } finally {
      setRunning(false);
    }
  };

  const copyClaimLink = async (lead: ProviderLead) => {
    setUpdatingId(lead.id);
    try {
      const res = await fetch(`/api/admin/leads/${lead.id}/claim-link`, { method: 'POST' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Error al generar el link');
      await navigator.clipboard.writeText(json.url).catch(() => {});
      toast({ title: 'Link copiado', description: json.url });
    } catch (err) {
      toast({ title: 'Error', description: (err as Error).message, variant: 'destructive' });
    } finally {
      setUpdatingId(null);
    }
  };

  const outreachAction = async (lead: ProviderLead, action: 'approve' | 'stop') => {
    if (action === 'stop' && !confirm(`¿Sacar a ${lead.business_name} de la secuencia de WhatsApp?`)) return;
    setUpdatingId(lead.id);
    try {
      const res = await fetch(`/api/admin/leads/${lead.id}/outreach`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Error');
      const outcome = json.result?.outcome;
      toast({
        title: action === 'stop' ? 'Fuera de la secuencia' : 'Aprobado',
        description: action === 'stop' ? lead.business_name
          : outcome === 'sent' ? 'Primer mensaje enviado por WhatsApp'
          : outcome === 'failed' ? `No se pudo enviar: ${json.result.error}`
          : 'En cola. Se envia cuando el envio este prendido.',
        variant: outcome === 'failed' ? 'destructive' : undefined,
      });
      reload();
    } catch (err) {
      toast({ title: 'Error', description: (err as Error).message, variant: 'destructive' });
    } finally {
      setUpdatingId(null);
    }
  };

  const toggleVivi = async (lead: ProviderLead) => {
    const action = lead.vivi_paused_at ? 'vivi_resume' : 'vivi_pause';
    try {
      const res = await fetch(`/api/admin/leads/${lead.id}/outreach`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Error');
      const paused = action === 'vivi_pause';
      setHistoryLead({ ...lead, vivi_paused_at: paused ? new Date().toISOString() : null, vivi_pause_reason: paused ? 'Pausada manualmente por un admin' : null });
      toast({ title: paused ? 'Vivi pausada' : 'Vivi reactivada', description: lead.business_name });
      reload();
    } catch (err) {
      toast({ title: 'Error', description: (err as Error).message, variant: 'destructive' });
    }
  };

  const openHistory = async (lead: ProviderLead) => {
    setHistoryLead(lead);
    setHistory(null);
    try {
      const res = await fetch(`/api/admin/leads/${lead.id}/outreach`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Error');
      setHistory(json.data);
    } catch (err) {
      setHistory([]);
      toast({ title: 'Error', description: (err as Error).message, variant: 'destructive' });
    }
  };

  const updateStatus = async (lead: ProviderLead, status: LeadStatus) => {
    setUpdatingId(lead.id);
    try {
      const res = await fetch(`/api/admin/leads/${lead.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Error al actualizar');
      reload();
    } catch (err) {
      toast({ title: 'Error', description: (err as Error).message, variant: 'destructive' });
    } finally {
      setUpdatingId(null);
    }
  };

  const counts = payload?.statusCounts || {};
  const totalLeads = Object.values(counts).reduce((s, n) => s + n, 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2"><Radar className="h-6 w-6" /> Prospeccion</h1>
          <p className="text-sm text-muted-foreground">Proveedores encontrados en Google Maps, con score y estado del pipeline.</p>
        </div>
        {payload && (
          <ExportButton data={payload.data} columns={exportColumns} filename="leads-proveedores" pdfTitle="Leads de proveedores" />
        )}
      </div>

      {payload && !payload.config.keyConfigured && (
        <div className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
          Falta la llave <code className="mx-1">GOOGLE_PLACES_API_KEY</code> en Vercel. Sin ella el cron diario no busca.
        </div>
      )}

      {payload && (
        <div className={`flex items-start gap-2 rounded-md border p-3 text-sm ${payload.config.outreach.sendEnabled ? 'border-emerald-300 bg-emerald-50 text-emerald-900' : 'border-amber-300 bg-amber-50 text-amber-900'}`}>
          <MessageCircle className="h-4 w-4 mt-0.5 shrink-0" />
          <div>
            {payload.config.outreach.sendEnabled
              ? <>Envio por WhatsApp <b>prendido</b>: los leads aprobados reciben mensajes (tope {payload.config.outreach.dailyCap}/dia).</>
              : <>Envio por WhatsApp <b>apagado</b>: puedes aprobar leads y quedan en cola, pero no sale ningun mensaje hasta prender <code>OUTREACH_SEND_ENABLED</code>.</>}
            {' '}Plantillas: {payload.config.outreach.templateSet === 'v2' ? 'nuevas (dia 0, 7 y 14)' : 'aprobadas (solo dia 0; los seguimientos esperan a las nuevas)'}.
            {!payload.config.outreach.kapsoConfigured && <> Falta configurar Kapso.</>}
            {!payload.config.outreach.webhookConfigured && <> Falta <code>KAPSO_WEBHOOK_SECRET</code> (sin el no se registran respuestas ni BAJA).</>}
          </div>
        </div>
      )}

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="h-auto flex-wrap">
          <TabsTrigger value="pipeline">Pipeline</TabsTrigger>
          <TabsTrigger value="leads">Leads</TabsTrigger>
          <TabsTrigger value="embudo">Embudo</TabsTrigger>
          <TabsTrigger value="busquedas">Busquedas</TabsTrigger>
        </TabsList>

      <TabsContent value="pipeline" className="space-y-6">
        <LeadPipeline onOpenLead={setOpenLeadId} reloadToken={crmReload} />
      </TabsContent>

      <TabsContent value="embudo" className="space-y-6">
      <ProspectingFunnel
        reloadToken={reloadToken}
        categoryLabels={CATEGORY_LABELS}
        onFindLead={name => {
          setStatusFilter('');
          setSearchInput(name);
          setSearch(name);
          setPage(1);
          setTab('leads');
        }}
        extraKpi={
          <Card>
            <CardContent className="pt-6">
              <p className="text-xs text-muted-foreground">Llamadas a Google</p>
              <p className="text-2xl font-bold">{payload?.usage.requestsToday ?? 0}<span className="text-sm font-normal text-muted-foreground">/{payload?.usage.dailyCap ?? 0} hoy</span></p>
              <p className="text-xs text-muted-foreground">{payload?.usage.requestsMonth ?? 0} este mes · {totalLeads} leads</p>
            </CardContent>
          </Card>
        }
      />

      </TabsContent>

      <TabsContent value="busquedas" className="space-y-6">
      <Card>
        <CardHeader><CardTitle className="text-base">Buscar ahora</CardTitle></CardHeader>
        <CardContent className="flex flex-wrap items-center gap-3">
          <select className={selectClass} value={searchTarget} onChange={e => setSearchTarget(e.target.value)} aria-label="Que buscar">
            <option value="">Que buscar…</option>
            {payload?.config.targets.map(t => <option key={t.key} value={t.key}>{t.term}</option>)}
          </select>
          <select className={selectClass} value={searchArea} onChange={e => setSearchArea(e.target.value)} aria-label="Municipio">
            <option value="">Municipio…</option>
            {payload?.config.areas.map(a => <option key={a.municipality} value={a.municipality}>{a.municipality}</option>)}
          </select>
          <Button onClick={runSearch} disabled={running || !searchTarget || !searchArea || !payload?.config.keyConfigured}>
            {running ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <MapPin className="h-4 w-4 mr-2" />}
            Buscar en Google Maps
          </Button>
          <p className="text-xs text-muted-foreground w-full">
            El cron diario recorre solo las combinaciones categoria × municipio. Esto sirve para empujar una en particular.
            Umbral de score para calificar: {payload?.config.scoreThreshold ?? '—'}.
          </p>
        </CardContent>
      </Card>

      </TabsContent>

      <TabsContent value="leads" className="space-y-6">
      <Card id="leads-table">
        <CardHeader><CardTitle className="text-base">Leads</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-3">
            <select className={selectClass} value={statusFilter} onChange={e => resetPage(setStatusFilter)(e.target.value)} aria-label="Status">
              <option value="">Todos los status</option>
              {STATUS_ORDER.map(s => <option key={s} value={s}>{STATUS_CONFIG[s].label} ({counts[s] || 0})</option>)}
            </select>
            <select className={selectClass} value={categoryFilter} onChange={e => resetPage(setCategoryFilter)(e.target.value)} aria-label="Categoria">
              <option value="">Todas las categorias</option>
              {Object.entries(payload?.categoryCounts || {}).map(([c, n]) => (
                <option key={c} value={c}>{CATEGORY_LABELS[c] || c} ({n.qualified}/{n.total})</option>
              ))}
            </select>
            <select className={selectClass} value={zoneFilter} onChange={e => resetPage(setZoneFilter)(e.target.value)} aria-label="Zona">
              <option value="">CDMX + EdoMex</option>
              <option value="ciudad-de-mexico">Ciudad de Mexico</option>
              <option value="estado-de-mexico">Estado de Mexico</option>
            </select>
            <form
              className="flex gap-2"
              onSubmit={e => { e.preventDefault(); setSearch(searchInput.trim()); setPage(1); }}
            >
              <Input value={searchInput} onChange={e => setSearchInput(e.target.value)} placeholder="Nombre, telefono o municipio" className="w-64" />
              <Button type="submit" variant="outline" size="icon" aria-label="Buscar"><Search className="h-4 w-4" /></Button>
            </form>
          </div>

          {loading && !payload ? (
            <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin" /></div>
          ) : (
            <div className={loading ? 'opacity-60' : ''}>
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Negocio</TableHead>
                      <TableHead>Categoria</TableHead>
                      <TableHead>Municipio</TableHead>
                      <TableHead>Telefono</TableHead>
                      <TableHead>Google</TableHead>
                      <TableHead>Score</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>WhatsApp</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(payload?.data || []).length === 0 && (
                      <TableRow><TableCell colSpan={8} className="text-center text-muted-foreground py-8">Sin leads con estos filtros</TableCell></TableRow>
                    )}
                    {(payload?.data || []).map(lead => (
                      <TableRow key={lead.id}>
                        <TableCell className="max-w-[240px]">
                          <button type="button" className="block max-w-full truncate text-left font-medium hover:underline" title="Abrir ficha" onClick={() => setOpenLeadId(lead.id)}>{lead.business_name}</button>
                          <div className="flex gap-2 text-xs text-muted-foreground">
                            {lead.source === 'self_signup' && <span className="rounded bg-sky-50 px-1.5 text-sky-700">Se registro solo</span>}
                            {lead.website && <a href={lead.website} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 hover:underline"><ExternalLink className="h-3 w-3" />web</a>}
                            {lead.instagram && <a href={`https://instagram.com/${lead.instagram}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 hover:underline"><Instagram className="h-3 w-3" />{lead.instagram}</a>}
                          </div>
                        </TableCell>
                        <TableCell className="text-xs">{CATEGORY_LABELS[lead.category || ''] || lead.category}<div className="text-muted-foreground">{lead.subcategory}</div></TableCell>
                        <TableCell className="text-xs">{lead.municipality}</TableCell>
                        <TableCell className="text-xs whitespace-nowrap">
                          {lead.phone_e164 ? <a href={`https://wa.me/${lead.phone_e164.replace('+', '')}`} target="_blank" rel="noopener noreferrer" className="hover:underline">{lead.phone_e164}</a> : '—'}
                        </TableCell>
                        <TableCell className="text-xs whitespace-nowrap">
                          {lead.rating ? `★ ${lead.rating} (${lead.reviews_count ?? 0})` : '—'}
                          {lead.google_maps_url && <a href={lead.google_maps_url} target="_blank" rel="noopener noreferrer" className="ml-1 inline-flex align-middle" aria-label="Abrir en Google Maps"><MapPin className="h-3 w-3" /></a>}
                        </TableCell>
                        <TableCell>
                          <span className="font-semibold" title={lead.score_reasons.join(' · ')}>{lead.score}</span>
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-2">
                            <Badge className={STATUS_CONFIG[lead.status].className}>{STATUS_CONFIG[lead.status].label}</Badge>
                            <select
                              className="h-7 rounded border border-input bg-background px-1 text-xs"
                              value={lead.status}
                              disabled={updatingId === lead.id}
                              onChange={e => updateStatus(lead, e.target.value as LeadStatus)}
                              aria-label="Cambiar status"
                            >
                              {STATUS_ORDER.map(s => <option key={s} value={s}>{STATUS_CONFIG[s].label}</option>)}
                            </select>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7"
                              disabled={updatingId === lead.id}
                              onClick={() => copyClaimLink(lead)}
                              aria-label="Copiar link de reclamo"
                              title="Copiar link de reclamo"
                            >
                              <Link2 className="h-4 w-4" />
                            </Button>
                          </div>
                        </TableCell>
                        <TableCell className="text-xs">
                          {(() => {
                            const o = outreachLabel(lead);
                            const canApprove = lead.status === 'qualified' && !lead.outreach_approved_at && !!lead.phone_e164 && !lead.opt_out_at;
                            const inCadence = !!lead.outreach_approved_at && !lead.last_inbound_at && !lead.opt_out_at && lead.outreach_step < 3;
                            return (
                              <div className="flex items-center gap-1 whitespace-nowrap">
                                <button type="button" className={`hover:underline ${o.className}`} onClick={() => openHistory(lead)} title={lead.last_inbound_text || 'Ver mensajes'}>
                                  {o.text}
                                </button>
                                {canApprove && (
                                  <Button size="sm" variant="outline" className="h-7 px-2 text-xs" disabled={updatingId === lead.id} onClick={() => outreachAction(lead, 'approve')}>
                                    <Send className="h-3 w-3 mr-1" />Aprobar
                                  </Button>
                                )}
                                {inCadence && (
                                  <Button size="icon" variant="ghost" className="h-7 w-7" disabled={updatingId === lead.id} onClick={() => outreachAction(lead, 'stop')} aria-label="Sacar de la secuencia" title="Sacar de la secuencia">
                                    <PauseCircle className="h-4 w-4" />
                                  </Button>
                                )}
                              </div>
                            );
                          })()}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <PaginationControls currentPage={page} totalItems={payload?.total || 0} pageSize={payload?.pageSize || 50} onPageChange={setPage} />
            </div>
          )}
        </CardContent>
      </Card>

      </TabsContent>

      {/* Historial de busquedas: va con la pestaña Busquedas (vive aqui por orden del archivo) */}
      {tab === 'busquedas' && (
      <Card>
        <CardHeader><CardTitle className="text-base">Ultimas busquedas</CardTitle></CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Fecha</TableHead>
                  <TableHead>Busqueda</TableHead>
                  <TableHead>Resultados</TableHead>
                  <TableHead>Nuevos</TableHead>
                  <TableHead>Duplicados</TableHead>
                  <TableHead>Llamadas</TableHead>
                  <TableHead>Origen</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(payload?.recentRuns || []).length === 0 && (
                  <TableRow><TableCell colSpan={7} className="text-center text-muted-foreground py-6">Aun no hay busquedas</TableCell></TableRow>
                )}
                {(payload?.recentRuns || []).map(r => (
                  <TableRow key={r.id}>
                    <TableCell className="text-xs whitespace-nowrap">{new Date(r.created_at).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' })}</TableCell>
                    <TableCell className="text-xs">
                      {r.query}
                      {r.error && <div className="text-red-600">{r.error}</div>}
                    </TableCell>
                    <TableCell className="text-xs">{r.results_count}</TableCell>
                    <TableCell className="text-xs">{r.new_leads}</TableCell>
                    <TableCell className="text-xs">{r.duplicates}</TableCell>
                    <TableCell className="text-xs">{r.api_requests}</TableCell>
                    <TableCell className="text-xs">{r.triggered_by === 'cron' ? 'Cron' : 'Manual'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
      )}
      </Tabs>

      <LeadDrawer leadId={openLeadId} onClose={() => setOpenLeadId(null)} onChanged={() => { setCrmReload(n => n + 1); }} />

      <Dialog open={!!historyLead} onOpenChange={open => { if (!open) setHistoryLead(null); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>WhatsApp · {historyLead?.business_name}</DialogTitle></DialogHeader>
          {historyLead && (
            <div className="flex items-center justify-between gap-2 rounded-md border p-2 text-xs">
              <span>
                {historyLead.vivi_paused_at
                  ? <>Vivi pausada{historyLead.vivi_pause_reason ? `: ${historyLead.vivi_pause_reason}` : ''}. Contesta tú desde WhatsApp.</>
                  : 'Vivi contesta automáticamente a este lead.'}
              </span>
              <Button size="sm" variant="outline" className="h-7 shrink-0 px-2 text-xs" onClick={() => toggleVivi(historyLead)}>
                {historyLead.vivi_paused_at ? 'Reactivar Vivi' : 'Pausar Vivi'}
              </Button>
            </div>
          )}
          {history === null ? (
            <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin" /></div>
          ) : history.length === 0 ? (
            <p className="text-sm text-muted-foreground py-4">Aun no hay mensajes con este lead.</p>
          ) : (
            <div className="max-h-[60vh] space-y-2 overflow-y-auto">
              {history.map(e => (
                <div key={e.id} className={`rounded-lg p-2 text-sm ${e.direction === 'inbound' ? 'bg-muted mr-8' : e.template_name === 'vivi' ? 'bg-violet-50 ml-8' : isRecoveryEvent(e.template_name) ? 'bg-amber-50 ml-8' : 'bg-emerald-50 ml-8'}`}>
                  {e.template_name === 'vivi' && <div className="mb-0.5 text-[11px] font-medium text-violet-700">Vivi (IA)</div>}
                  {e.direction === 'outbound' && isRecoveryEvent(e.template_name) && <div className="mb-0.5 text-[11px] font-medium text-amber-700">Recordatorio automatico</div>}
                  {e.direction === 'outbound' && e.template_name?.startsWith('touch_') && <div className="mb-0.5 text-[11px] font-medium text-emerald-700">Aviso automatico</div>}
                  <div className="whitespace-pre-wrap break-words">{e.body || e.template_name}</div>
                  <div className="mt-1 text-[11px] text-muted-foreground">
                    {new Date(e.created_at).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' })}
                    {e.step ? ` · paso ${e.step}` : ''} · {e.status}
                    {e.error && <span className="text-red-600"> · {e.error}</span>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
