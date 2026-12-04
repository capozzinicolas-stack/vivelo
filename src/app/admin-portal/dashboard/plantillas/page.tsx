'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { FileCheck2, RefreshCw, Search, Loader2, ExternalLink, MessageSquareReply } from 'lucide-react';

interface Template {
  id: string;
  name: string;
  language: string;
  status: string;
  category: string;
  header: string | null;
  body: string;
  footer: string | null;
  buttons: { type: string; text: string; url?: string }[];
  params: string[];
  rejectedReason: string | null;
  usage: string | null;
}

const STATUS: Record<string, { label: string; className: string }> = {
  APPROVED: { label: 'Aprobada', className: 'bg-green-100 text-green-800' },
  PENDING: { label: 'En revisión', className: 'bg-amber-100 text-amber-800' },
  IN_APPEAL: { label: 'En apelación', className: 'bg-amber-100 text-amber-800' },
  REJECTED: { label: 'Rechazada', className: 'bg-red-100 text-red-800' },
  PAUSED: { label: 'Pausada', className: 'bg-zinc-200 text-zinc-700' },
  DISABLED: { label: 'Desactivada', className: 'bg-zinc-200 text-zinc-700' },
};
const CATEGORY: Record<string, string> = { UTILITY: 'Utilidad', MARKETING: 'Marketing', AUTHENTICATION: 'Autenticación' };

const FILTERS = [
  { key: 'all', label: 'Todas' },
  { key: 'APPROVED', label: 'Aprobadas' },
  { key: 'PENDING', label: 'En revisión' },
  { key: 'REJECTED', label: 'Rechazadas' },
  { key: 'used', label: 'En uso' },
] as const;

function Highlighted({ text }: { text: string }) {
  const parts = text.split(/(\{\{\s*\w+\s*\}\})/g);
  return (
    <>
      {parts.map((p, i) => /^\{\{/.test(p)
        ? <span key={i} className="rounded bg-deep-purple/10 px-1 font-medium text-deep-purple">{p}</span>
        : <span key={i}>{p}</span>)}
    </>
  );
}

export default function PlantillasPage() {
  const [templates, setTemplates] = useState<Template[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [fetchedAt, setFetchedAt] = useState<string | null>(null);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['key']>('all');
  const [q, setQ] = useState('');

  const fetchTemplates = useCallback(() => {
    return fetch('/api/admin/whatsapp/templates', { cache: 'no-store' })
      .then(async res => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Error');
        setTemplates(json.data);
        setFetchedAt(json.fetchedAt);
        setError(null);
      })
      .catch(e => setError((e as Error).message))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { fetchTemplates(); }, [fetchTemplates]);

  const load = () => { setLoading(true); fetchTemplates(); };

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: templates.length, used: templates.filter(t => t.usage).length };
    for (const t of templates) c[t.status] = (c[t.status] || 0) + 1;
    return c;
  }, [templates]);

  const visible = useMemo(() => {
    const term = q.trim().toLowerCase();
    return templates
      .filter(t => filter === 'all' || (filter === 'used' ? !!t.usage : t.status === filter))
      .filter(t => !term || t.name.toLowerCase().includes(term) || t.body.toLowerCase().includes(term) || t.usage?.toLowerCase().includes(term))
      .sort((a, b) => Number(!!b.usage) - Number(!!a.usage) || a.name.localeCompare(b.name));
  }, [templates, filter, q]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold">
            <FileCheck2 className="h-6 w-6" /> Plantillas de WhatsApp
          </h1>
          <p className="text-sm text-muted-foreground">
            Espejo de las plantillas en Meta (número de Kapso). Cada aviso usa su plantilla en cuanto Meta la aprueba.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={load} disabled={loading}>
          {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
          Actualizar
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {FILTERS.map(f => (
          <Button key={f.key} size="sm" variant={filter === f.key ? 'default' : 'outline'} onClick={() => setFilter(f.key)}>
            {f.label} <span className="ml-1 opacity-70">{counts[f.key] ?? 0}</span>
          </Button>
        ))}
        <div className="relative ml-auto w-full sm:w-64">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar nombre o texto" className="pl-8" />
        </div>
      </div>

      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {fetchedAt && <p className="text-xs text-muted-foreground">Leído de Meta: {new Date(fetchedAt).toLocaleString('es-MX')}</p>}

      {loading && !templates.length ? (
        <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {visible.map(t => {
            const st = STATUS[t.status] ?? { label: t.status, className: 'bg-zinc-100 text-zinc-700' };
            return (
              <Card key={`${t.name}-${t.language}`}>
                <CardContent className="space-y-3 p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <code className="break-all text-sm font-semibold">{t.name}</code>
                    <Badge className={st.className} variant="secondary">{st.label}</Badge>
                    <Badge variant="outline">{CATEGORY[t.category] ?? t.category}</Badge>
                    <span className="text-xs text-muted-foreground">{t.language}</span>
                  </div>
                  <p className={`text-xs ${t.usage ? 'text-deep-purple' : 'text-muted-foreground'}`}>
                    {t.usage ?? 'No la usa ningún envío automático'}
                  </p>
                  {t.rejectedReason && <p className="text-xs text-red-700">Motivo de rechazo: {t.rejectedReason}</p>}
                  <div className="space-y-1 rounded-lg bg-[#e7f7e3] p-3 text-sm text-zinc-900 dark:bg-emerald-950 dark:text-emerald-50">
                    {t.header && <p className="font-semibold">{t.header}</p>}
                    <p className="whitespace-pre-wrap"><Highlighted text={t.body} /></p>
                    {t.footer && <p className="text-xs opacity-70">{t.footer}</p>}
                  </div>
                  {t.buttons.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {t.buttons.map((b, i) => (
                        <span key={i} className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs">
                          {b.type === 'URL' ? <ExternalLink className="h-3 w-3" /> : <MessageSquareReply className="h-3 w-3" />}
                          {b.text}
                        </span>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
          {!visible.length && !loading && <p className="text-sm text-muted-foreground">No hay plantillas con este filtro.</p>}
        </div>
      )}
    </div>
  );
}
