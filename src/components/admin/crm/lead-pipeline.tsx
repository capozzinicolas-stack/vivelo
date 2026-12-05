'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Loader2, RefreshCw, Search, Hand, Clock, Video, Link2, Sprout } from 'lucide-react';
import { cn } from '@/lib/utils';
import { slotLabel } from '@/lib/vivi-agenda/slots';
import { PIPELINE_COLUMNS, timeAgo, type PipelineCard, type PipelineStage } from '@/lib/prospecting/pipeline';

const FILTERS = [
  { key: 'all', label: 'Todos' },
  { key: 'human', label: 'Pidio humano' },
  { key: 'window', label: 'Ventana 24 h abierta' },
  { key: 'meeting', label: 'Con junta' },
  { key: 'stale', label: 'Sin respuesta +3 d' },
] as const;
type FilterKey = (typeof FILTERS)[number]['key'];

const DAY_MS = 24 * 60 * 60 * 1000;

function matches(c: PipelineCard, f: FilterKey, now: number): boolean {
  if (f === 'human') return c.flags.needsHuman;
  if (f === 'window') return c.flags.windowOpen;
  if (f === 'meeting') return !!c.flags.meetingAt;
  if (f === 'stale') return c.lastDirection === 'outbound' && !!c.lastActivityAt && now - new Date(c.lastActivityAt).getTime() > 3 * DAY_MS;
  return true;
}

function Card({ c, onOpen }: { c: PipelineCard; onOpen: (id: string) => void }) {
  return (
    <button
      type="button"
      onClick={() => onOpen(c.id)}
      className={cn(
        'w-full rounded-lg border bg-card p-3 text-left shadow-sm transition-colors hover:border-deep-purple/40 hover:bg-muted/40',
        c.flags.needsHuman && 'border-red-300 dark:border-red-800',
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <p className="line-clamp-2 text-sm font-medium">{c.business}</p>
        <span className="shrink-0 text-[11px] text-muted-foreground">{timeAgo(c.lastActivityAt)}</span>
      </div>
      <p className="mt-0.5 truncate text-xs text-muted-foreground">{[c.subcategory || c.category, c.municipality].filter(Boolean).join(' · ')}</p>
      {c.lastMessage && (
        <p className="mt-2 line-clamp-2 text-xs">
          <span className="text-muted-foreground">{c.lastDirection === 'inbound' ? 'Lead: ' : 'Nosotros: '}</span>
          {c.lastMessage}
        </p>
      )}
      <div className="mt-2 flex flex-wrap gap-1">
        {c.flags.needsHuman && <Chip className="bg-red-100 text-red-800"><Hand className="h-3 w-3" />Pidio humano</Chip>}
        {c.flags.meetingAt && <Chip className="bg-violet-100 text-violet-800"><Video className="h-3 w-3" />{slotLabel(c.flags.meetingAt)}</Chip>}
        {c.flags.windowOpen && <Chip className="bg-emerald-100 text-emerald-800"><Clock className="h-3 w-3" />Ventana abierta</Chip>}
        {c.flags.openedLink && c.stage !== 'claimed' && c.stage !== 'active' && c.stage !== 'sale' && <Chip className="bg-amber-100 text-amber-800"><Link2 className="h-3 w-3" />Abrio link</Chip>}
        {c.organic && <Chip className="bg-sky-100 text-sky-800"><Sprout className="h-3 w-3" />Organico</Chip>}
      </div>
    </button>
  );
}

function Chip({ className, children }: { className: string; children: React.ReactNode }) {
  return <span className={cn('inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium', className)}>{children}</span>;
}

/** Tablero por etapas: cada lead contactado en su columna, filtros rapidos y clic para abrir su ficha */
export function LeadPipeline({ onOpenLead, reloadToken }: { onOpenLead: (id: string) => void; reloadToken?: number }) {
  const [cards, setCards] = useState<PipelineCard[] | null>(null);
  // Momento de la ultima carga: referencia para "sin respuesta +3 d"
  const [loadedAt, setLoadedAt] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<FilterKey>('all');
  const [q, setQ] = useState('');
  const [showClosed, setShowClosed] = useState(false);

  const fetchCards = useCallback(() => {
    return fetch('/api/admin/leads/pipeline', { cache: 'no-store' })
      .then(async r => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || 'Error');
        setCards(j.data);
        setLoadedAt(Date.now());
        setError(null);
      })
      .catch(e => setError((e as Error).message))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { fetchCards(); }, [fetchCards, reloadToken]);

  const visible = useMemo(() => {
    const now = loadedAt;
    const term = q.trim().toLowerCase();
    return (cards || []).filter(c => matches(c, filter, now) && (!term || c.business.toLowerCase().includes(term)));
  }, [cards, filter, q, loadedAt]);

  const columns: { key: PipelineStage; label: string; hint: string }[] = showClosed
    ? [...PIPELINE_COLUMNS, { key: 'closed', label: 'Perdidos / baja', hint: 'No les interesa o pidieron baja' }]
    : PIPELINE_COLUMNS;

  const counts = useMemo(() => {
    const now = loadedAt;
    const out: Record<string, number> = {};
    for (const f of FILTERS) out[f.key] = (cards || []).filter(c => c.stage !== 'closed' && matches(c, f.key, now)).length;
    return out;
  }, [cards, loadedAt]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {FILTERS.map(f => (
          <Button key={f.key} size="sm" variant={filter === f.key ? 'default' : 'outline'} onClick={() => setFilter(f.key)}>
            {f.label} <span className="ml-1 opacity-70">{counts[f.key] ?? 0}</span>
          </Button>
        ))}
        <Button size="sm" variant={showClosed ? 'default' : 'ghost'} onClick={() => setShowClosed(v => !v)}>
          {showClosed ? 'Ocultar perdidos' : 'Ver perdidos'}
        </Button>
        <div className="ml-auto flex w-full items-center gap-2 sm:w-auto">
          <div className="relative flex-1 sm:w-56">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar negocio" className="pl-8" />
          </div>
          <Button size="icon" variant="outline" aria-label="Actualizar" onClick={() => { setLoading(true); fetchCards(); }} disabled={loading}>
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
          </Button>
        </div>
      </div>

      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      {cards === null && loading ? (
        <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
      ) : (
        <div className="-mx-1 flex gap-3 overflow-x-auto px-1 pb-2">
          {columns.map(col => {
            const items = visible.filter(c => c.stage === col.key);
            return (
              <section key={col.key} className="flex w-72 shrink-0 flex-col rounded-xl bg-muted/50 p-2" aria-label={col.label}>
                <header className="px-1 pb-2">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold">{col.label}</h3>
                    <span className="rounded-full bg-background px-2 text-xs text-muted-foreground">{items.length}</span>
                  </div>
                  <p className="text-[11px] text-muted-foreground">{col.hint}</p>
                </header>
                <div className="flex max-h-[65vh] flex-col gap-2 overflow-y-auto">
                  {items.slice(0, 100).map(c => <Card key={c.id} c={c} onOpen={onOpenLead} />)}
                  {items.length > 100 && <p className="px-1 text-xs text-muted-foreground">+{items.length - 100} mas (usa el buscador)</p>}
                  {!items.length && <p className="px-1 py-4 text-center text-xs text-muted-foreground">Nadie aqui</p>}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
