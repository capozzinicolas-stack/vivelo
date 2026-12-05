'use client';

import { use, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useToast } from '@/hooks/use-toast';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';
import { renderTemplateText, templateParamsFor } from '@/lib/wa-inbox-utils';
import {
  Inbox, Search, Loader2, Send, ArrowLeft, Bot, User, Check, CheckCheck, AlertTriangle, X, Tag,
  StickyNote, PauseCircle, PlayCircle, Lock, FileText, ExternalLink, Archive, ArchiveRestore, PanelRight,
} from 'lucide-react';

// ─── Tipos ────────────────────────────────────────────────────

type Kind = 'lead' | 'provider' | 'client' | 'unknown';

interface ConversationRow {
  id: string;
  phone_e164: string;
  displayName: string;
  kind: Kind;
  leadStatus: string | null;
  viviPaused: boolean | null;
  assigned_to: string | null;
  tags: string[];
  status: 'open' | 'closed';
  last_message_at: string | null;
  last_message_preview: string | null;
  last_direction: string | null;
  unread_count: number;
}

interface Message {
  id: string;
  direction: 'inbound' | 'outbound';
  kind: string;
  body: string | null;
  template_name: string | null;
  template_params: Record<string, string> | null;
  status: string;
  error: string | null;
  source: string | null;
  sentByName: string | null;
  created_at: string;
}

interface Note { id: string; body: string; authorName: string; mine: boolean; created_at: string }

interface Detail {
  conversation: ConversationRow & { windowOpen: boolean; last_inbound_at: string | null; lead_id: string | null };
  messages: Message[];
  notes: Note[];
  lead: {
    id: string; business_name: string; status: string; subcategory: string | null; municipality: string | null;
    rating: number | null; claim_opened_at: string | null; claimed_at: string | null;
    vivi_paused_at: string | null; vivi_pause_reason: string | null;
  } | null;
  profile: { id: string; full_name: string | null; email: string | null; role: string; created_at: string } | null;
  services: { id: string; title: string; status: string; slug: string | null }[];
  bookings: { id: string; status: string; event_date: string; total: number }[];
}

interface Template { name: string; language: string; status: string; body: string; params: string[]; usage: string | null }

const FILTERS = [
  { key: 'all', label: 'Abiertas' },
  { key: 'unread', label: 'Sin leer' },
  { key: 'mine', label: 'Mías' },
  { key: 'unassigned', label: 'Sin asignar' },
  { key: 'closed', label: 'Cerradas' },
] as const;
type FilterKey = (typeof FILTERS)[number]['key'];

const KIND: Record<Kind, { label: string; className: string }> = {
  lead: { label: 'Prospecto', className: 'bg-indigo-100 text-indigo-800' },
  provider: { label: 'Proveedor', className: 'bg-emerald-100 text-emerald-800' },
  client: { label: 'Cliente', className: 'bg-amber-100 text-amber-800' },
  unknown: { label: 'Otro', className: 'bg-zinc-100 text-zinc-700' },
};

const LEAD_STATUS: Record<string, string> = {
  new: 'Nuevo', qualified: 'Calificado', contacted: 'Contactado', replied: 'Respondió', meeting: 'Junta',
  registered: 'Registrado', service_published: 'Servicio publicado', first_sale: 'Primera venta',
  lost: 'Perdido', opted_out: 'Pidió baja', discarded: 'Descartado',
};

const SOURCE_LABEL: Record<string, string> = { vivi: 'Vivi', sistema: 'Automático', kapso: 'App de Kapso', admin: 'Equipo' };

const POLL_LIST_MS = 5000;
const POLL_THREAD_MS = 4000;

// ─── Utilidades ───────────────────────────────────────────────

function timeShort(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });
  const diff = (now.getTime() - d.getTime()) / 86400000;
  if (diff < 6) return d.toLocaleDateString('es-MX', { weekday: 'short' });
  return d.toLocaleDateString('es-MX', { day: 'numeric', month: 'short' });
}

function dayLabel(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date(Date.now() - 86400000);
  if (d.toDateString() === today.toDateString()) return 'Hoy';
  if (d.toDateString() === yesterday.toDateString()) return 'Ayer';
  return d.toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' });
}

function windowLeft(lastInbound: string | null): string | null {
  if (!lastInbound) return null;
  const ms = new Date(lastInbound).getTime() + 24 * 3600000 - Date.now();
  if (ms <= 0) return null;
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  return h > 0 ? `${h} h ${m} min` : `${m} min`;
}

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { cache: 'no-store', ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) } });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `Error ${res.status}`);
  return json as T;
}

// ─── Pagina ───────────────────────────────────────────────────

export default function InboxPage({ searchParams }: { searchParams: Promise<{ c?: string }> }) {
  // ?c=<conversacion> abre esa conversacion (link desde la ficha del lead en Prospeccion)
  const { c: initialConversation } = use(searchParams);
  const { toast } = useToast();
  const [filter, setFilter] = useState<FilterKey>('all');
  const [q, setQ] = useState('');
  const [tagFilter, setTagFilter] = useState<string>('');
  const [rows, setRows] = useState<ConversationRow[]>([]);
  const [admins, setAdmins] = useState<{ id: string; full_name: string | null; email: string | null }[]>([]);
  const [allTags, setAllTags] = useState<string[]>([]);
  const [counts, setCounts] = useState({ unread: 0, mine: 0, unassigned: 0 });
  const [loadingList, setLoadingList] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(initialConversation || null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [showPanel, setShowPanel] = useState(true);
  const [templates, setTemplates] = useState<Template[]>([]);

  const loadList = useCallback(async () => {
    const params = new URLSearchParams({ filter });
    if (q.trim()) params.set('q', q.trim());
    if (tagFilter) params.set('tag', tagFilter);
    try {
      const json = await api<{ data: ConversationRow[]; admins: typeof admins; tags: string[]; counts: typeof counts }>(`/api/admin/inbox?${params}`);
      setRows(json.data);
      setAdmins(json.admins);
      setAllTags(json.tags);
      setCounts(json.counts);
    } catch (e) {
      console.error('[Inbox]', e);
    } finally {
      setLoadingList(false);
    }
  }, [filter, q, tagFilter]);

  const loadDetail = useCallback(async (id: string) => {
    try {
      const json = await api<Detail>(`/api/admin/inbox/${id}?read=1`);
      setDetail(prev => (prev && prev.conversation.id !== id ? prev : json));
    } catch (e) {
      console.error('[Inbox]', e);
    }
  }, []);

  // Lista: carga y refresco casi en tiempo real
  useEffect(() => {
    const t = setTimeout(loadList, q ? 250 : 0);
    const iv = setInterval(() => { if (document.visibilityState === 'visible') loadList(); }, POLL_LIST_MS);
    return () => { clearTimeout(t); clearInterval(iv); };
  }, [loadList, q]);

  // Conversacion abierta
  useEffect(() => {
    if (!selectedId) return;
    const t = setTimeout(() => loadDetail(selectedId), 0);
    const iv = setInterval(() => { if (document.visibilityState === 'visible') loadDetail(selectedId); }, POLL_THREAD_MS);
    return () => { clearTimeout(t); clearInterval(iv); };
  }, [selectedId, loadDetail]);

  // Plantillas aprobadas (para la ventana cerrada)
  useEffect(() => {
    api<{ data: Template[] }>('/api/admin/whatsapp/templates')
      .then(j => setTemplates(j.data))
      .catch(() => setTemplates([]));
  }, []);
  const templateMap = useMemo(() => Object.fromEntries(templates.map(t => [t.name, t])), [templates]);

  const patch = async (body: Record<string, unknown>) => {
    if (!selectedId) return;
    try {
      await api(`/api/admin/inbox/${selectedId}`, { method: 'PATCH', body: JSON.stringify(body) });
      await Promise.all([loadDetail(selectedId), loadList()]);
    } catch (e) {
      toast({ title: 'No se pudo guardar', description: (e as Error).message, variant: 'destructive' });
    }
  };

  const selectedRow = rows.find(r => r.id === selectedId);

  return (
    <div className="-m-6 flex h-dvh overflow-hidden bg-background pt-16 lg:-m-8 lg:pt-0">
      {/* Lista */}
      <aside className={cn('flex w-full flex-col border-r md:w-80 lg:w-96', selectedId && 'hidden md:flex')}>
        <div className="space-y-3 border-b p-3">
          <h1 className="flex items-center gap-2 text-lg font-bold"><Inbox className="h-5 w-5" /> Inbox WhatsApp</h1>
          <div className="relative">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar nombre, teléfono o mensaje" className="pl-8" />
          </div>
          <div className="flex flex-wrap gap-1">
            {FILTERS.map(f => {
              const n = f.key === 'unread' ? counts.unread : f.key === 'mine' ? counts.mine : f.key === 'unassigned' ? counts.unassigned : null;
              return (
                <button key={f.key} onClick={() => setFilter(f.key)}
                  className={cn('rounded-full border px-2.5 py-1 text-xs', filter === f.key ? 'border-deep-purple bg-deep-purple text-white' : 'hover:bg-muted')}>
                  {f.label}{n ? <span className="ml-1 font-semibold">{n}</span> : null}
                </button>
              );
            })}
          </div>
          {allTags.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {allTags.map(t => (
                <button key={t} onClick={() => setTagFilter(tagFilter === t ? '' : t)}
                  className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px]', tagFilter === t ? 'bg-gold text-deep-purple' : 'bg-muted text-muted-foreground')}>
                  <Tag className="h-3 w-3" />{t}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="flex-1 overflow-y-auto">
          {loadingList && !rows.length ? (
            <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
          ) : rows.length === 0 ? (
            <p className="p-6 text-center text-sm text-muted-foreground">No hay conversaciones con este filtro.</p>
          ) : rows.map(r => (
            <button key={r.id} onClick={() => { if (r.id !== selectedId) { setDetail(null); setSelectedId(r.id); } }}
              className={cn('flex w-full gap-3 border-b px-3 py-3 text-left hover:bg-muted/60', selectedId === r.id && 'bg-muted')}>
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-deep-purple/10 text-sm font-semibold text-deep-purple">
                {r.displayName.replace(/[^\p{L}\p{N}]/gu, '').slice(0, 1).toUpperCase() || '#'}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-2">
                  <span className={cn('truncate text-sm', r.unread_count > 0 ? 'font-bold' : 'font-medium')}>{r.displayName}</span>
                  <span className={cn('shrink-0 text-[11px]', r.unread_count > 0 ? 'font-semibold text-green-700' : 'text-muted-foreground')}>{timeShort(r.last_message_at)}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-xs text-muted-foreground">
                    {r.last_direction === 'outbound' && <CheckCheck className="mr-0.5 inline h-3 w-3" />}
                    {r.last_message_preview || ''}
                  </span>
                  {r.unread_count > 0 && <span className="rounded-full bg-green-600 px-1.5 text-[10px] font-bold text-white">{r.unread_count}</span>}
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-1">
                  <span className={cn('rounded px-1.5 py-px text-[10px] font-medium', KIND[r.kind].className)}>{KIND[r.kind].label}</span>
                  {r.leadStatus && <span className="text-[10px] text-muted-foreground">{LEAD_STATUS[r.leadStatus] ?? r.leadStatus}</span>}
                  {r.viviPaused && <span className="text-[10px] text-amber-700">· Vivi en pausa</span>}
                  {r.assigned_to && <span className="text-[10px] text-muted-foreground">· {admins.find(a => a.id === r.assigned_to)?.full_name?.split(' ')[0] ?? 'Asignada'}</span>}
                  {r.tags.slice(0, 2).map(t => <span key={t} className="rounded bg-muted px-1 text-[10px]">{t}</span>)}
                </div>
              </div>
            </button>
          ))}
        </div>
      </aside>

      {/* Conversacion */}
      <section className={cn('flex min-w-0 flex-1 flex-col', !selectedId && 'hidden md:flex')}>
        {!selectedId ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 text-muted-foreground">
            <Inbox className="h-10 w-10" />
            <p className="text-sm">Elige una conversación</p>
          </div>
        ) : !detail ? (
          <div className="flex flex-1 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
        ) : (
          <Thread
            detail={detail}
            title={selectedRow?.displayName ?? detail.conversation.displayName ?? detail.lead?.business_name ?? detail.profile?.full_name ?? detail.conversation.phone_e164}
            templateMap={templateMap}
            approvedTemplates={templates.filter(t => t.status === 'APPROVED')}
            onBack={() => { setSelectedId(null); setDetail(null); }}
            onTogglePanel={() => setShowPanel(s => !s)}
            onSent={() => { loadDetail(detail.conversation.id); loadList(); }}
          />
        )}
      </section>

      {/* Ficha */}
      {selectedId && detail && showPanel && (
        <aside className="hidden w-80 shrink-0 overflow-y-auto border-l xl:block">
          <ContactPanel detail={detail} admins={admins} allTags={allTags} onPatch={patch}
            onNotesChanged={() => loadDetail(detail.conversation.id)} />
        </aside>
      )}
    </div>
  );
}

// ─── Conversacion ─────────────────────────────────────────────

function Thread({ detail, title, templateMap, approvedTemplates, onBack, onTogglePanel, onSent }: {
  detail: Detail;
  title: string;
  templateMap: Record<string, Template>;
  approvedTemplates: Template[];
  onBack: () => void;
  onTogglePanel: () => void;
  onSent: () => void;
}) {
  const { toast } = useToast();
  const conv = detail.conversation;
  const endRef = useRef<HTMLDivElement>(null);
  const lastId = detail.messages.at(-1)?.id;
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [tplName, setTplName] = useState('');
  const [tplParams, setTplParams] = useState<Record<string, string>>({});
  const left = windowLeft(conv.last_inbound_at);
  const isOpen = conv.windowOpen && !!left;

  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); }, [lastId, conv.id]);

  const firstName = (detail.profile?.full_name || '').trim().split(/\s+/)[0] || 'equipo';
  const pickTemplate = (name: string) => {
    setTplName(name);
    const t = approvedTemplates.find(x => x.name === name);
    const defaults: Record<string, string> = {};
    for (const p of t?.params || []) {
      if (p === 'nombre') defaults[p] = firstName;
      else if (p === 'negocio' && detail.lead) defaults[p] = detail.lead.business_name;
      else defaults[p] = '';
    }
    setTplParams(defaults);
  };
  const tpl = approvedTemplates.find(t => t.name === tplName);

  const send = async () => {
    if (sending) return;
    const payload = isOpen
      ? (text.trim() ? { text: text.trim() } : null)
      : (tpl ? { template: { name: tpl.name, language: tpl.language, params: tplParams } } : null);
    if (!payload) return;
    setSending(true);
    try {
      await api(`/api/admin/inbox/${conv.id}/messages`, { method: 'POST', body: JSON.stringify(payload) });
      setText('');
      setTplName('');
      setTplParams({});
      onSent();
    } catch (e) {
      toast({ title: 'No se envió', description: (e as Error).message, variant: 'destructive' });
    } finally {
      setSending(false);
    }
  };

  return (
    <>
      <header className="flex items-center gap-2 border-b px-3 py-2">
        <Button variant="ghost" size="icon" className="md:hidden" onClick={onBack} aria-label="Volver a la lista"><ArrowLeft className="h-4 w-4" /></Button>
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">{title}</p>
          <p className="text-xs text-muted-foreground">
            {conv.phone_e164} · {isOpen ? <span className="text-green-700">ventana abierta ({left})</span> : <span>ventana cerrada</span>}
          </p>
        </div>
        <Button variant="ghost" size="icon" className="hidden xl:inline-flex" onClick={onTogglePanel} aria-label="Mostrar u ocultar ficha"><PanelRight className="h-4 w-4" /></Button>
      </header>

      <div className="flex-1 space-y-1 overflow-y-auto bg-[#efeae2] px-3 py-4 dark:bg-zinc-900 sm:px-6">
        {detail.messages.length === 0 && <p className="text-center text-sm text-muted-foreground">Sin mensajes todavía.</p>}
        {detail.messages.map((m, i) => {
          const day = dayLabel(m.created_at);
          const showDay = i === 0 || day !== dayLabel(detail.messages[i - 1].created_at);
          const out = m.direction === 'outbound';
          const t = m.template_name ? templateMap[m.template_name] : undefined;
          const content = m.kind === 'template' && t ? renderTemplateText(t.body, templateParamsFor(m, t.body)) : m.body;
          return (
            <div key={m.id}>
              {showDay && <div className="my-3 text-center"><span className="rounded-md bg-white/80 px-2 py-0.5 text-[11px] text-zinc-600 shadow-sm dark:bg-zinc-800 dark:text-zinc-300">{day}</span></div>}
              <div className={cn('flex', out ? 'justify-end' : 'justify-start')}>
                <div className={cn('max-w-[85%] rounded-lg px-3 py-1.5 text-sm shadow-sm sm:max-w-[70%]',
                  out ? 'bg-[#d9fdd3] text-zinc-900 dark:bg-emerald-900 dark:text-emerald-50' : 'bg-white text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100')}>
                  {out && (
                    <p className="mb-0.5 flex items-center gap-1 text-[11px] font-medium text-deep-purple dark:text-emerald-200">
                      {m.source === 'vivi' ? <Bot className="h-3 w-3" /> : m.source === 'admin' ? <User className="h-3 w-3" /> : <FileText className="h-3 w-3" />}
                      {m.source === 'admin' ? m.sentByName ?? 'Equipo' : SOURCE_LABEL[m.source || 'sistema'] ?? m.source}
                      {m.kind === 'template' && m.template_name && <span className="font-normal opacity-70">· {m.template_name}</span>}
                    </p>
                  )}
                  <p className="whitespace-pre-wrap break-words">{content || <span className="italic opacity-60">(sin texto)</span>}</p>
                  <p className="mt-0.5 flex items-center justify-end gap-1 text-[10px] text-zinc-500 dark:text-zinc-400">
                    {new Date(m.created_at).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}
                    {out && <StatusTick status={m.status} error={m.error} />}
                  </p>
                  {out && m.status === 'failed' && m.error && <p className="text-[11px] text-red-700">{m.error}</p>}
                </div>
              </div>
            </div>
          );
        })}
        <div ref={endRef} />
      </div>

      <footer className="border-t p-3">
        {isOpen ? (
          <div className="flex items-end gap-2">
            <Textarea value={text} onChange={e => setText(e.target.value)} rows={2} placeholder="Escribe una respuesta…"
              className="min-h-[44px] resize-none"
              onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }} />
            <Button onClick={send} disabled={sending || !text.trim()} aria-label="Enviar mensaje">
              {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            </Button>
          </div>
        ) : (
          <div className="space-y-2">
            <p className="flex items-center gap-1 text-xs text-muted-foreground">
              <Lock className="h-3 w-3" /> Pasaron más de 24 h desde su último mensaje: Meta solo permite plantillas aprobadas.
            </p>
            <Select value={tplName} onValueChange={pickTemplate}>
              <SelectTrigger><SelectValue placeholder="Elegir plantilla aprobada" /></SelectTrigger>
              <SelectContent>
                {approvedTemplates.map(t => <SelectItem key={`${t.name}-${t.language}`} value={t.name}>{t.name}</SelectItem>)}
              </SelectContent>
            </Select>
            {tpl && (
              <>
                {tpl.params.length > 0 && (
                  <div className="grid gap-2 sm:grid-cols-2">
                    {tpl.params.map(p => (
                      <Input key={p} value={tplParams[p] ?? ''} placeholder={p} aria-label={p}
                        onChange={e => setTplParams(s => ({ ...s, [p]: e.target.value }))} />
                    ))}
                  </div>
                )}
                <p className="whitespace-pre-wrap rounded-md bg-[#d9fdd3] p-2 text-sm text-zinc-900 dark:bg-emerald-900 dark:text-emerald-50">
                  {renderTemplateText(tpl.body, tplParams)}
                </p>
                <Button onClick={send} disabled={sending || tpl.params.some(p => !tplParams[p]?.trim())} className="w-full">
                  {sending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />} Enviar plantilla
                </Button>
              </>
            )}
          </div>
        )}
      </footer>
    </>
  );
}

function StatusTick({ status, error }: { status: string; error: string | null }) {
  if (status === 'failed') return <span title={error ?? 'No entregado'}><AlertTriangle className="h-3 w-3 text-red-600" /></span>;
  if (status === 'read') return <CheckCheck className="h-3 w-3 text-sky-500" />;
  if (status === 'delivered') return <CheckCheck className="h-3 w-3" />;
  return <Check className="h-3 w-3" />;
}

// ─── Ficha del contacto ───────────────────────────────────────

function ContactPanel({ detail, admins, allTags, onPatch, onNotesChanged }: {
  detail: Detail;
  admins: { id: string; full_name: string | null; email: string | null }[];
  allTags: string[];
  onPatch: (body: Record<string, unknown>) => Promise<void>;
  onNotesChanged: () => void;
}) {
  const { toast } = useToast();
  const conv = detail.conversation;
  const [newTag, setNewTag] = useState('');
  const [note, setNote] = useState('');
  const [savingNote, setSavingNote] = useState(false);
  const kind: Kind = detail.profile?.role === 'client' ? 'client' : detail.profile?.role === 'provider' ? 'provider' : detail.lead ? 'lead' : 'unknown';

  const addTag = (t: string) => {
    const tag = t.trim().toLowerCase();
    if (!tag || conv.tags.includes(tag)) return;
    onPatch({ tags: [...conv.tags, tag] });
    setNewTag('');
  };
  const saveNote = async () => {
    if (!note.trim()) return;
    setSavingNote(true);
    try {
      await api(`/api/admin/inbox/${conv.id}/notes`, { method: 'POST', body: JSON.stringify({ body: note.trim() }) });
      setNote('');
      onNotesChanged();
    } catch (e) {
      toast({ title: 'No se guardó la nota', description: (e as Error).message, variant: 'destructive' });
    } finally {
      setSavingNote(false);
    }
  };
  const deleteNote = async (id: string) => {
    try {
      await api(`/api/admin/inbox/${conv.id}/notes?noteId=${id}`, { method: 'DELETE' });
      onNotesChanged();
    } catch (e) {
      toast({ title: 'No se borró', description: (e as Error).message, variant: 'destructive' });
    }
  };

  return (
    <div className="space-y-5 p-4 text-sm">
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <Badge variant="secondary" className={KIND[kind].className}>{KIND[kind].label}</Badge>
          {detail.lead && <span className="text-xs text-muted-foreground">{LEAD_STATUS[detail.lead.status] ?? detail.lead.status}</span>}
        </div>
        <p className="font-semibold">{detail.lead?.business_name || detail.profile?.full_name || conv.phone_e164}</p>
        {detail.profile?.full_name && detail.lead && <p className="text-xs text-muted-foreground">{detail.profile.full_name}</p>}
        {detail.profile?.email && <p className="break-all text-xs text-muted-foreground">{detail.profile.email}</p>}
        {detail.lead && (
          <p className="text-xs text-muted-foreground">
            {[detail.lead.subcategory, detail.lead.municipality, detail.lead.rating ? `${detail.lead.rating}★` : null].filter(Boolean).join(' · ')}
          </p>
        )}
        {detail.lead && (
          <p className="text-xs">
            {detail.lead.claimed_at ? '✅ Reclamó su perfil' : detail.lead.claim_opened_at ? '👀 Abrió su link, no lo ha reclamado' : 'Aún no abre su link'}
          </p>
        )}
        {detail.lead && (
          <Link href={`/dashboard/prospeccion?q=${encodeURIComponent(detail.lead.business_name)}`} className="inline-flex items-center gap-1 text-xs text-deep-purple hover:underline">
            Ver en Prospección <ExternalLink className="h-3 w-3" />
          </Link>
        )}
      </div>

      {detail.lead && (
        <div className="space-y-2 rounded-lg border p-3">
          <p className="flex items-center gap-1 text-xs font-semibold"><Bot className="h-3.5 w-3.5" /> Vivi</p>
          <p className="text-xs text-muted-foreground">
            {detail.lead.vivi_paused_at ? `En pausa${detail.lead.vivi_pause_reason ? `: ${detail.lead.vivi_pause_reason}` : ''}` : 'Contesta sola los mensajes de este prospecto'}
          </p>
          <Button size="sm" variant="outline" className="w-full" onClick={() => onPatch({ vivi: detail.lead!.vivi_paused_at ? 'resume' : 'pause' })}>
            {detail.lead.vivi_paused_at ? <><PlayCircle className="mr-1 h-4 w-4" /> Reactivar a Vivi</> : <><PauseCircle className="mr-1 h-4 w-4" /> Pausar a Vivi</>}
          </Button>
          <p className="text-[11px] text-muted-foreground">Si contestas desde aquí, Vivi se pausa sola.</p>
        </div>
      )}

      <div className="space-y-1.5">
        <p className="text-xs font-semibold">Asignada a</p>
        <Select value={conv.assigned_to ?? 'none'} onValueChange={v => onPatch({ assignedTo: v === 'none' ? null : v })}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="none">Sin asignar</SelectItem>
            {admins.map(a => <SelectItem key={a.id} value={a.id}>{a.full_name || a.email}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-1.5">
        <p className="text-xs font-semibold">Etiquetas</p>
        <div className="flex flex-wrap gap-1">
          {conv.tags.map(t => (
            <span key={t} className="inline-flex items-center gap-1 rounded-full bg-gold/30 px-2 py-0.5 text-xs text-deep-purple">
              {t}
              <button onClick={() => onPatch({ tags: conv.tags.filter(x => x !== t) })} aria-label={`Quitar etiqueta ${t}`}><X className="h-3 w-3" /></button>
            </span>
          ))}
          {!conv.tags.length && <span className="text-xs text-muted-foreground">Sin etiquetas</span>}
        </div>
        <div className="flex gap-1">
          <Input value={newTag} onChange={e => setNewTag(e.target.value)} placeholder="Nueva etiqueta" className="h-8 text-xs"
            list="inbox-tags" onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addTag(newTag); } }} />
          <datalist id="inbox-tags">{allTags.filter(t => !conv.tags.includes(t)).map(t => <option key={t} value={t} />)}</datalist>
          <Button size="sm" variant="outline" className="h-8" onClick={() => addTag(newTag)}>Agregar</Button>
        </div>
      </div>

      {detail.services.length > 0 && (
        <div className="space-y-1">
          <p className="text-xs font-semibold">Servicios</p>
          {detail.services.slice(0, 6).map(s => (
            <p key={s.id} className="flex justify-between gap-2 text-xs">
              <span className="truncate">{s.title}</span><span className="shrink-0 text-muted-foreground">{s.status}</span>
            </p>
          ))}
        </div>
      )}
      {detail.bookings.length > 0 && (
        <div className="space-y-1">
          <p className="text-xs font-semibold">Reservas</p>
          {detail.bookings.map(b => (
            <p key={b.id} className="flex justify-between gap-2 text-xs">
              <span>{b.event_date}</span><span className="text-muted-foreground">{b.status} · ${Number(b.total).toLocaleString('es-MX')}</span>
            </p>
          ))}
        </div>
      )}

      <div className="space-y-2">
        <p className="flex items-center gap-1 text-xs font-semibold"><StickyNote className="h-3.5 w-3.5" /> Notas internas</p>
        {detail.notes.map(n => (
          <div key={n.id} className="rounded-md bg-amber-50 p-2 text-xs text-zinc-800 dark:bg-amber-950 dark:text-amber-50">
            <p className="whitespace-pre-wrap">{n.body}</p>
            <p className="mt-1 flex items-center justify-between text-[10px] opacity-70">
              <span>{n.authorName} · {new Date(n.created_at).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' })}</span>
              {n.mine && <button onClick={() => deleteNote(n.id)} className="hover:underline">Borrar</button>}
            </p>
          </div>
        ))}
        <Textarea value={note} onChange={e => setNote(e.target.value)} rows={2} placeholder="Solo la ve el equipo" className="text-xs" />
        <Button size="sm" className="w-full" onClick={saveNote} disabled={savingNote || !note.trim()}>
          {savingNote && <Loader2 className="mr-1 h-3 w-3 animate-spin" />} Guardar nota
        </Button>
      </div>

      <Button variant="outline" size="sm" className="w-full" onClick={() => onPatch({ status: conv.status === 'closed' ? 'open' : 'closed' })}>
        {conv.status === 'closed' ? <><ArchiveRestore className="mr-1 h-4 w-4" /> Reabrir conversación</> : <><Archive className="mr-1 h-4 w-4" /> Cerrar conversación</>}
      </Button>
    </div>
  );
}
