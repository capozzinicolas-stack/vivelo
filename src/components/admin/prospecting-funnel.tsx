'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Loader2, AlertTriangle, Bot, MessageCircleReply, SearchX } from 'lucide-react';
import type { FunnelSummary, FunnelBreakdownRow, GoalProgress, AttentionItem } from '@/lib/prospecting/funnel';

interface FunnelPayload {
  funnel: FunnelSummary;
  goal: GoalProgress;
  targets: { dailyContacts: number; responseRate: number; registerRate: number };
  contactsToday: number;
  dailyCap: number;
  attention: AttentionItem[];
  failedRuns: { id: string; query: string; error: string; created_at: string }[];
}

const pct = (n: number | null) => (n === null ? '—' : `${Math.round(n * 100)}%`);
const shortDate = (iso: string) => new Date(iso).toLocaleString('es-MX', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

function Kpi({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: 'good' | 'bad' }) {
  return (
    <Card>
      <CardContent className="pt-6">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className={`text-2xl font-bold ${tone === 'good' ? 'text-emerald-700' : tone === 'bad' ? 'text-amber-700' : ''}`}>{value}</p>
        {sub && <p className="text-xs text-muted-foreground">{sub}</p>}
      </CardContent>
    </Card>
  );
}

function BreakdownTable({ rows, title, labelOf }: { rows: FunnelBreakdownRow[]; title: string; labelOf: (k: string) => string }) {
  return (
    <div>
      <p className="mb-2 text-sm font-medium">{title}</p>
      {rows.length === 0 ? (
        <p className="text-xs text-muted-foreground">Aun no hay leads contactados.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead />
              <TableHead className="text-right">Contactados</TableHead>
              <TableHead className="text-right">Respondieron</TableHead>
              <TableHead className="text-right">Reclamaron</TableHead>
              <TableHead className="text-right">Activos</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.slice(0, 8).map(r => (
              <TableRow key={r.key}>
                <TableCell className="text-xs">{labelOf(r.key)}</TableCell>
                <TableCell className="text-right text-xs">{r.contacted}</TableCell>
                <TableCell className="text-right text-xs">{r.replied} <span className="text-muted-foreground">({pct(r.responseRate)})</span></TableCell>
                <TableCell className="text-right text-xs">{r.claimed}</TableCell>
                <TableCell className="text-right text-xs">{r.active}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}

/**
 * Embudo de prospeccion: avance contra la meta de 100 activos, embudo por
 * etapa, desglose por categoria / municipio y pendientes del equipo.
 */
export function ProspectingFunnel({
  reloadToken,
  categoryLabels,
  onFindLead,
  extraKpi,
}: {
  reloadToken: number;
  categoryLabels: Record<string, string>;
  onFindLead: (businessName: string) => void;
  extraKpi?: ReactNode;
}) {
  const [data, setData] = useState<FunnelPayload | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/admin/leads/funnel')
      .then(async res => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Error al cargar el embudo');
        return json as FunnelPayload;
      })
      .then(json => { if (!cancelled) { setData(json); setError(null); } })
      .catch(err => { if (!cancelled) setError(err.message); });
    return () => { cancelled = true; };
  }, [reloadToken]);

  if (error) {
    return <p className="text-sm text-red-600">{error}</p>;
  }
  if (!data) {
    return <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin" /></div>;
  }

  const { funnel, goal, targets } = data;
  const stage = (k: string) => funnel.stages.find(s => s.key === k)?.count ?? 0;
  const contacted = stage('contacted');
  const responseRate = contacted ? stage('replied') / contacted : null;
  const registerRate = contacted ? stage('claimed') / contacted : null;
  const maxCount = Math.max(1, funnel.stages[0]?.count ?? 1);
  const goalPct = Math.min(100, Math.round((goal.activeProviders / goal.target) * 100));

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <Kpi
          label="Proveedores activos (meta 100)"
          value={<>{goal.activeProviders}<span className="text-sm font-normal text-muted-foreground">/{goal.target}</span></>}
          sub={<>Dia {goal.daysElapsed} de 90 · a ritmo serian {goal.expectedByToday}</>}
          tone={goal.onTrack ? 'good' : 'bad'}
        />
        <Kpi
          label="Contactos hoy"
          value={<>{data.contactsToday}<span className="text-sm font-normal text-muted-foreground">/{targets.dailyContacts}</span></>}
          sub={<>Meta {targets.dailyContacts}/dia · tope actual {data.dailyCap}</>}
          tone={data.contactsToday >= targets.dailyContacts ? 'good' : undefined}
        />
        <Kpi
          label="Tasa de respuesta"
          value={pct(responseRate)}
          sub={<>Meta {pct(targets.responseRate)} · {stage('replied')} de {contacted}</>}
          tone={responseRate === null ? undefined : responseRate >= targets.responseRate ? 'good' : 'bad'}
        />
        <Kpi
          label="Contacto → perfil reclamado"
          value={pct(registerRate)}
          sub={<>Meta {pct(targets.registerRate)} · {stage('claimed')} de {contacted}</>}
          tone={registerRate === null ? undefined : registerRate >= targets.registerRate ? 'good' : 'bad'}
        />
        {extraKpi}
      </div>

      <div className="grid gap-4 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader><CardTitle className="text-base">Embudo</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            <div className="h-2 w-full overflow-hidden rounded-full bg-muted" title={`${goalPct}% de la meta`}>
              <div className="h-full rounded-full bg-primary" style={{ width: `${goalPct}%` }} />
            </div>
            <p className="pb-2 text-xs text-muted-foreground">{goal.activeProviders} de {goal.target} proveedores activos · quedan {goal.daysLeft} dias</p>
            {funnel.stages.map(s => (
              <div key={s.key} className="grid grid-cols-[9.5rem_1fr_4.5rem] items-center gap-3 text-sm">
                <span className="truncate text-xs text-muted-foreground">{s.label}</span>
                <div className="h-6 overflow-hidden rounded bg-muted">
                  {s.count > 0 && (
                    <div
                      className="flex h-full items-center rounded bg-primary/80 px-2 text-xs font-medium text-primary-foreground"
                      style={{ width: `${Math.max(6, (s.count / maxCount) * 100)}%` }}
                    >
                      {s.count}
                    </div>
                  )}
                </div>
                <span className="text-right text-xs text-muted-foreground">{s.stepRate === null ? (s.count === 0 ? '0' : '') : pct(s.stepRate)}</span>
              </div>
            ))}
            <p className="pt-1 text-[11px] text-muted-foreground">El % es contra la etapa anterior. No cuenta leads de prueba (nombre que empieza con &quot;PRUEBA&quot;).</p>
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader><CardTitle className="text-base">Necesitan tu atencion ({data.attention.length + data.failedRuns.length})</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {data.attention.length === 0 && data.failedRuns.length === 0 && (
              <p className="text-sm text-muted-foreground">Nada pendiente.</p>
            )}
            {data.attention.slice(0, 8).map(a => (
              <button
                key={a.leadId}
                type="button"
                onClick={() => onFindLead(a.business)}
                className="flex w-full items-start gap-2 rounded-md border p-2 text-left text-sm hover:bg-muted"
              >
                {a.kind === 'vivi_handoff'
                  ? <Bot className="mt-0.5 h-4 w-4 shrink-0 text-violet-700" />
                  : <MessageCircleReply className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />}
                <span className="min-w-0">
                  <span className="block truncate font-medium">{a.business}</span>
                  <span className="block text-xs text-muted-foreground">
                    {a.kind === 'vivi_handoff' ? `Vivi te paso la conversacion: ${a.detail}` : a.detail}
                    {a.at && ` · ${shortDate(a.at)}`}
                  </span>
                </span>
              </button>
            ))}
            {data.failedRuns.map(r => (
              <div key={r.id} className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 p-2 text-sm">
                <SearchX className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                <span className="min-w-0">
                  <span className="block truncate font-medium">Busqueda con error</span>
                  <span className="block text-xs text-muted-foreground">{r.query} · {shortDate(r.created_at)}</span>
                </span>
              </div>
            ))}
            {data.attention.length > 8 && (
              <p className="flex items-center gap-1 text-xs text-muted-foreground"><AlertTriangle className="h-3 w-3" /> y {data.attention.length - 8} mas</p>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader><CardTitle className="text-base">Que esta funcionando</CardTitle></CardHeader>
        <CardContent className="grid gap-6 lg:grid-cols-2">
          <BreakdownTable rows={funnel.byCategory} title="Por categoria" labelOf={k => categoryLabels[k] || k} />
          <BreakdownTable rows={funnel.byMunicipality} title="Por alcaldia / municipio" labelOf={k => k} />
        </CardContent>
      </Card>
    </div>
  );
}
