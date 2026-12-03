'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useToast } from '@/hooks/use-toast';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Loader2, Clapperboard, Copy, Download, AlertTriangle, Image as ImageIcon, Film, RotateCcw } from 'lucide-react';

type Status = 'image_pending' | 'video_pending' | 'merging' | 'ready' | 'failed';

interface ContentPost {
  id: string;
  audience: 'clientes' | 'proveedores';
  format: 'feed' | 'reel';
  brief: string;
  status: Status;
  headline: string | null;
  caption: string | null;
  hashtags: string[];
  voice_script: string | null;
  image_url: string | null;
  audio_url: string | null;
  final_video_url: string | null;
  error: string | null;
  cost_usd: number;
  created_at: string;
}

const STATUS_LABEL: Record<Status, { text: string; className: string }> = {
  image_pending: { text: 'Generando imagen…', className: 'bg-amber-100 text-amber-800' },
  video_pending: { text: 'Generando video…', className: 'bg-amber-100 text-amber-800' },
  merging: { text: 'Agregando la voz…', className: 'bg-amber-100 text-amber-800' },
  ready: { text: 'Listo', className: 'bg-emerald-100 text-emerald-800' },
  failed: { text: 'Fallo', className: 'bg-red-100 text-red-800' },
};

const IDEAS: Record<'clientes' | 'proveedores', string[]> = {
  clientes: [
    'Taquiza para una posada de oficina: todo resuelto sin estrés',
    'Checklist rápido para organizar un cumpleaños en casa',
    'Mesa de dulces para baby shower con colores pastel',
  ],
  proveedores: [
    'Taquero que recibe más pedidos desde que tiene su perfil en Vivelo',
    'Publicar tu negocio de eventos es gratis: solo pagas cuando vendes',
    'Early Adopter: 0% de comisión los 3 meses después del lanzamiento',
  ],
};

const pending = (s: Status) => s !== 'ready' && s !== 'failed';
const selectClass = 'h-9 rounded-md border border-input bg-background px-3 text-sm';

export default function GeneradorPostsPage() {
  const { toast } = useToast();
  const [posts, setPosts] = useState<ContentPost[]>([]);
  const [config, setConfig] = useState<{ fal: boolean; elevenlabs: boolean; anthropic: boolean } | null>(null);
  const [loading, setLoading] = useState(true);
  const [audience, setAudience] = useState<'clientes' | 'proveedores'>('clientes');
  const [format, setFormat] = useState<'feed' | 'reel'>('feed');
  const [brief, setBrief] = useState('');
  const [creating, setCreating] = useState(false);
  const postsRef = useRef<ContentPost[]>([]);
  useEffect(() => { postsRef.current = posts; }, [posts]);

  useEffect(() => {
    fetch('/api/admin/content')
      .then(r => r.json())
      .then(json => { setPosts(json.data || []); setConfig(json.config || null); })
      .catch(() => toast({ title: 'Error', description: 'No se pudieron cargar los posts', variant: 'destructive' }))
      .finally(() => setLoading(false));
  }, [toast]);

  const poll = useCallback(async () => {
    const inFlight = postsRef.current.filter(p => pending(p.status));
    for (const p of inFlight) {
      try {
        const res = await fetch(`/api/admin/content/${p.id}`);
        const json = await res.json();
        if (res.ok && json.data) setPosts(prev => prev.map(x => (x.id === p.id ? json.data : x)));
      } catch { /* reintenta en el siguiente ciclo */ }
    }
  }, []);

  const hasPending = posts.some(p => pending(p.status));
  useEffect(() => {
    if (!hasPending) return;
    const t = setInterval(poll, 8000);
    return () => clearInterval(t);
  }, [hasPending, poll]);

  const create = async () => {
    setCreating(true);
    try {
      const res = await fetch('/api/admin/content', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ audience, format, brief }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Error al generar');
      setPosts(prev => [json.data, ...prev]);
      setBrief('');
      toast({ title: 'Generando', description: format === 'reel' ? 'El reel tarda 2 a 4 minutos.' : 'La imagen tarda unos 30 segundos.' });
    } catch (err) {
      toast({ title: 'Error', description: (err as Error).message, variant: 'destructive' });
    } finally {
      setCreating(false);
    }
  };

  const [retrying, setRetrying] = useState<string | null>(null);
  const retry = async (p: ContentPost) => {
    setRetrying(p.id);
    try {
      const res = await fetch(`/api/admin/content/${p.id}`, { method: 'POST' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'No se pudo reintentar');
      setPosts(prev => prev.map(x => (x.id === p.id ? json.data : x)));
    } catch (err) {
      toast({ title: 'Error', description: (err as Error).message, variant: 'destructive' });
    } finally {
      setRetrying(null);
    }
  };

  const copyText = async (p: ContentPost) => {
    const text = `${p.caption}\n\n${p.hashtags.join(' ')}`;
    await navigator.clipboard.writeText(text).catch(() => {});
    toast({ title: 'Copy copiado' });
  };

  const missing = config && (!config.fal || !config.elevenlabs || !config.anthropic);
  const estCost = format === 'reel' ? '~0.40 USD' : '~0.16 USD';

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2"><Clapperboard className="h-6 w-6" /> Generador de posts</h1>
        <p className="text-sm text-muted-foreground">Escribe el tema y se genera el copy, la imagen y (en reels) un video vertical con la voz de Vivelo. Tú revisas y publicas.</p>
      </div>

      {missing && (
        <div className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
          Falta configurar: {[!config.fal && 'FAL_KEY', !config.elevenlabs && 'ELEVENLABS_API_KEY', !config.anthropic && 'ANTHROPIC_API_KEY'].filter(Boolean).join(', ')}.
        </div>
      )}

      <Card>
        <CardHeader><CardTitle className="text-base">Nuevo post</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-3">
            <div className="space-y-1">
              <Label htmlFor="audience">Para quién</Label>
              <select id="audience" className={selectClass} value={audience} onChange={e => setAudience(e.target.value as 'clientes' | 'proveedores')}>
                <option value="clientes">Clientes (Instagram, TikTok, FB)</option>
                <option value="proveedores">Proveedores (reclutamiento)</option>
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="format">Formato</Label>
              <select id="format" className={selectClass} value={format} onChange={e => setFormat(e.target.value as 'feed' | 'reel')}>
                <option value="feed">Post de feed (imagen 4:5)</option>
                <option value="reel">Reel / historia (video 9:16 con voz)</option>
              </select>
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="brief">Tema o idea</Label>
            <Textarea id="brief" rows={3} value={brief} onChange={e => setBrief(e.target.value)} placeholder="Ej. Taquiza para una posada de oficina: todo resuelto sin estrés" maxLength={1000} />
            <div className="flex flex-wrap gap-2 pt-1">
              {IDEAS[audience].map(idea => (
                <button key={idea} type="button" onClick={() => setBrief(idea)} className="rounded-full border px-3 py-1 text-xs text-muted-foreground hover:bg-muted">
                  {idea}
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-center gap-3">
            <Button onClick={create} disabled={creating || brief.trim().length < 10 || !!missing}>
              {creating ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : format === 'reel' ? <Film className="h-4 w-4 mr-2" /> : <ImageIcon className="h-4 w-4 mr-2" />}
              {creating ? 'Redactando…' : 'Generar'}
            </Button>
            <span className="text-xs text-muted-foreground">Costo aprox. {estCost} por post</span>
          </div>
        </CardContent>
      </Card>

      {loading ? (
        <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin" /></div>
      ) : posts.length === 0 ? (
        <p className="text-sm text-muted-foreground">Aún no hay posts generados.</p>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {posts.map(p => (
            <Card key={p.id} className="overflow-hidden">
              <div className={`relative bg-muted ${p.format === 'reel' ? 'aspect-[9/16]' : 'aspect-[4/5]'}`}>
                {p.final_video_url ? (
                  <video src={p.final_video_url} controls playsInline className="h-full w-full object-cover" />
                ) : p.image_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={p.image_url} alt={p.headline || 'Imagen generada'} className="h-full w-full object-cover" />
                ) : (
                  <div className="flex h-full items-center justify-center text-muted-foreground">
                    {pending(p.status) ? <Loader2 className="h-6 w-6 animate-spin" /> : <AlertTriangle className="h-6 w-6" />}
                  </div>
                )}
                {pending(p.status) && p.image_url && (
                  <div className="absolute inset-x-0 bottom-0 flex items-center gap-2 bg-black/60 p-2 text-xs text-white">
                    <Loader2 className="h-3 w-3 animate-spin" /> {STATUS_LABEL[p.status].text}
                  </div>
                )}
              </div>
              <CardContent className="space-y-2 pt-4 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge className={STATUS_LABEL[p.status].className}>{STATUS_LABEL[p.status].text}</Badge>
                  <Badge variant="outline">{p.audience}</Badge>
                  <Badge variant="outline">{p.format === 'reel' ? 'Reel' : 'Feed'}</Badge>
                  <span className="ml-auto text-xs text-muted-foreground">${Number(p.cost_usd).toFixed(2)}</span>
                </div>
                {p.headline && <p className="font-semibold">{p.headline}</p>}
                {p.caption && <p className="whitespace-pre-wrap text-muted-foreground">{p.caption}</p>}
                {p.hashtags.length > 0 && <p className="text-xs text-indigo-700">{p.hashtags.join(' ')}</p>}
                {p.voice_script && <p className="text-xs"><span className="font-medium">Voz:</span> “{p.voice_script}”</p>}
                {p.error && <p className="text-xs text-red-600">{p.error}</p>}
                <div className="flex flex-wrap gap-2 pt-1">
                  {p.status === 'failed' && (
                    <Button size="sm" onClick={() => retry(p)} disabled={retrying === p.id}>
                      {retrying === p.id ? <Loader2 className="h-3 w-3 mr-1 animate-spin" /> : <RotateCcw className="h-3 w-3 mr-1" />}Reintentar
                    </Button>
                  )}
                  {p.caption && <Button size="sm" variant="outline" onClick={() => copyText(p)}><Copy className="h-3 w-3 mr-1" />Copiar copy</Button>}
                  {p.image_url && <Button size="sm" variant="outline" asChild><a href={p.image_url} download target="_blank" rel="noopener noreferrer"><Download className="h-3 w-3 mr-1" />Imagen</a></Button>}
                  {p.final_video_url && <Button size="sm" variant="outline" asChild><a href={p.final_video_url} download target="_blank" rel="noopener noreferrer"><Download className="h-3 w-3 mr-1" />Video</a></Button>}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
