'use client';

import { useState, useEffect, useMemo } from 'react';
import Link from 'next/link';
import { getAllServices, updateServiceStatus, approveDeletion, rejectDeletion, approveService, rejectService, requestServiceRevision } from '@/lib/supabase/queries';
import { useCatalog } from '@/providers/catalog-provider';
import { MediaGallery } from '@/components/services/media-gallery';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { PaginationControls } from '@/components/ui/pagination-controls';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from '@/components/ui/alert-dialog';
import { useToast } from '@/hooks/use-toast';
import { Star, Pause, CheckCircle, Archive, Loader2, Trash2, XCircle, AlertTriangle, Eye, Pencil, MapPin, Search, ArrowUpDown, ArrowUp, ArrowDown, Clock, MessageSquare } from 'lucide-react';
import { ExportButton } from '@/components/ui/export-button';
import { ServiceCommentDialog } from '@/components/admin/service-comment-dialog';
import type { ExportColumn } from '@/lib/export';
import type { Service, ServiceStatus } from '@/types/database';

const PAGE_SIZE = 20;
const statusTabs = ['all', 'pending_review', 'needs_revision', 'active', 'paused', 'archived', 'deletion'] as const;
const tabLabels: Record<string, string> = { all: 'Todos', pending_review: 'Pendientes', needs_revision: 'En Revision', active: 'Activos', paused: 'Pausados', archived: 'Archivados', deletion: 'Solicitudes de eliminacion' };
const statusColors: Record<string, string> = { active: 'bg-green-100 text-green-800', draft: 'bg-gray-100 text-gray-800', pending_review: 'bg-blue-100 text-blue-800', needs_revision: 'bg-orange-100 text-orange-800', paused: 'bg-yellow-100 text-yellow-800', archived: 'bg-red-100 text-red-800' };

const tabCounts = (services: Service[]) => {
  const deletion = services.filter(s => s.deletion_requested).length;
  return {
    all: services.length,
    pending_review: services.filter(s => s.status === 'pending_review').length,
    needs_revision: services.filter(s => s.status === 'needs_revision').length,
    active: services.filter(s => s.status === 'active').length,
    paused: services.filter(s => s.status === 'paused').length,
    archived: services.filter(s => s.status === 'archived').length,
    deletion,
  };
};

export default function AdminServiciosPage() {
  const { categoryMap, categories, zones, getZoneLabel } = useCatalog();
  const [tab, setTab] = useState('all');
  const [services, setServices] = useState<Service[]>([]);
  const [loading, setLoading] = useState(true);
  const [preview, setPreview] = useState<Service | null>(null);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [zoneFilter, setZoneFilter] = useState('all');
  const [page, setPage] = useState(1);
  const [sortKey, setSortKey] = useState<string>('created_at');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [revisionService, setRevisionService] = useState<Service | null>(null);
  const [revisionNotes, setRevisionNotes] = useState('');
  const [rejectNotes, setRejectNotes] = useState('');
  const [commentService, setCommentService] = useState<Service | null>(null);
  const { toast } = useToast();

  useEffect(() => {
    getAllServices().then(setServices).finally(() => setLoading(false));
  }, []);

  const counts = useMemo(() => tabCounts(services), [services]);
  const deletionRequests = useMemo(() => services.filter(s => s.deletion_requested), [services]);

  const filtered = useMemo(() => {
    let result = tab === 'all'
      ? services
      : tab === 'deletion'
        ? deletionRequests
        : services.filter(s => s.status === tab);

    // Search filter
    if (search) {
      const q = search.toLowerCase();
      result = result.filter(s =>
        s.title.toLowerCase().includes(q) ||
        (s.provider?.full_name || '').toLowerCase().includes(q)
      );
    }

    // Category filter
    if (categoryFilter !== 'all') {
      result = result.filter(s => s.category === categoryFilter);
    }

    // Zone filter
    if (zoneFilter !== 'all') {
      result = result.filter(s => s.zones.includes(zoneFilter));
    }

    // Sort
    result = [...result].sort((a, b) => {
      let aVal: string | number = '';
      let bVal: string | number = '';
      switch (sortKey) {
        case 'title': aVal = a.title.toLowerCase(); bVal = b.title.toLowerCase(); break;
        case 'base_price': aVal = a.base_price; bVal = b.base_price; break;
        case 'avg_rating': aVal = a.avg_rating; bVal = b.avg_rating; break;
        case 'created_at': aVal = a.created_at; bVal = b.created_at; break;
        default: aVal = a.created_at; bVal = b.created_at;
      }
      if (aVal < bVal) return sortDir === 'asc' ? -1 : 1;
      if (aVal > bVal) return sortDir === 'asc' ? 1 : -1;
      return 0;
    });

    return result;
  }, [services, tab, deletionRequests, search, categoryFilter, zoneFilter, sortKey, sortDir]);

  const paginated = useMemo(() => {
    const start = (page - 1) * PAGE_SIZE;
    return filtered.slice(start, start + PAGE_SIZE);
  }, [filtered, page]);

  const handleSort = (key: string) => {
    if (sortKey === key) {
      setSortDir(prev => prev === 'asc' ? 'desc' : 'asc');
    } else {
      setSortKey(key);
      setSortDir('asc');
    }
  };

  const sortIcon = (column: string) => {
    if (sortKey !== column) return (<ArrowUpDown className="h-3 w-3 ml-1 opacity-40" />);
    return sortDir === 'asc'
      ? (<ArrowUp className="h-3 w-3 ml-1" />)
      : (<ArrowDown className="h-3 w-3 ml-1" />);
  };

  const handleAction = async (id: string, status: ServiceStatus, title: string) => {
    const labels: Record<string, string> = { active: 'Aprobado', paused: 'Pausado', archived: 'Archivado' };
    try {
      await updateServiceStatus(id, status);
      setServices(prev => prev.map(s => s.id === id ? { ...s, status } : s));
      toast({ title: `Servicio ${labels[status]}`, description: `"${title}" ha sido ${labels[status].toLowerCase()}.` });
    } catch {
      toast({ title: 'Error', variant: 'destructive' });
    }
  };

  const handleApproveDeletion = async (s: Service) => {
    try {
      await approveDeletion(s.id);
      setServices(prev => prev.map(svc => svc.id === s.id ? { ...svc, status: 'archived' as ServiceStatus, deletion_requested: false } : svc));
      toast({ title: 'Eliminacion aprobada', description: `"${s.title}" ha sido archivado.` });
    } catch {
      toast({ title: 'Error', variant: 'destructive' });
    }
  };

  const handleRejectDeletion = async (s: Service) => {
    try {
      await rejectDeletion(s.id);
      setServices(prev => prev.map(svc => svc.id === s.id ? { ...svc, deletion_requested: false } : svc));
      toast({ title: 'Solicitud rechazada', description: `La solicitud para "${s.title}" ha sido rechazada.` });
    } catch {
      toast({ title: 'Error', variant: 'destructive' });
    }
  };

  // Non-blocking email notification to provider
  const sendStatusEmail = (providerId: string, serviceId: string, serviceTitle: string, status: 'approved' | 'rejected' | 'needs_revision', notes?: string) => {
    fetch('/api/admin/service-status-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ providerId, serviceId, serviceTitle, status, notes }),
    }).catch(err => console.error('[Email] Service status email failed:', err));
  };

  const handleApprove = async (s: Service) => {
    try {
      await approveService(s.id, s.provider_id, s.title);
      setServices(prev => prev.map(svc => svc.id === s.id ? { ...svc, status: 'active' as ServiceStatus } : svc));
      toast({ title: 'Servicio aprobado', description: `"${s.title}" ya esta visible para clientes.` });
      sendStatusEmail(s.provider_id, s.id, s.title, 'approved');
    } catch {
      toast({ title: 'Error', variant: 'destructive' });
    }
  };

  const handleReject = async (s: Service, notes?: string) => {
    try {
      await rejectService(s.id, s.provider_id, s.title, notes || undefined);
      setServices(prev => prev.map(svc => svc.id === s.id ? { ...svc, status: 'archived' as ServiceStatus } : svc));
      setRejectNotes('');
      toast({ title: 'Servicio rechazado', description: `"${s.title}" ha sido rechazado.` });
      sendStatusEmail(s.provider_id, s.id, s.title, 'rejected', notes || undefined);
    } catch {
      toast({ title: 'Error', variant: 'destructive' });
    }
  };

  const handleRequestRevision = async () => {
    if (!revisionService || revisionNotes.trim().length < 10) return;
    try {
      await requestServiceRevision(revisionService.id, revisionService.provider_id, revisionService.title, revisionNotes.trim());
      setServices(prev => prev.map(svc => svc.id === revisionService.id ? { ...svc, status: 'needs_revision' as ServiceStatus, admin_notes: revisionNotes.trim() } : svc));
      toast({ title: 'Ajustes solicitados', description: `Se notifico al proveedor de "${revisionService.title}".` });
      sendStatusEmail(revisionService.provider_id, revisionService.id, revisionService.title, 'needs_revision', revisionNotes.trim());
      setRevisionService(null);
      setRevisionNotes('');
    } catch {
      toast({ title: 'Error', variant: 'destructive' });
    }
  };

  const exportColumns: ExportColumn[] = [
    { header: 'Titulo', accessor: 'title' },
    { header: 'Proveedor', accessor: (r) => r.provider?.full_name || '' },
    { header: 'Categoria', accessor: (r) => categoryMap[r.category]?.label || r.category },
    { header: 'Zona(s)', accessor: (r) => (r.zones || []).map((z: string) => getZoneLabel(z)).join(', ') },
    { header: 'Precio', accessor: (r) => `$${r.base_price?.toLocaleString()} ${r.price_unit}` },
    { header: 'Estado', accessor: 'status' },
    { header: 'Rating', accessor: 'avg_rating' },
    { header: 'Creado', accessor: (r) => new Date(r.created_at).toLocaleDateString('es-MX') },
  ];

  if (loading) return <div className="flex justify-center py-16"><Loader2 className="h-8 w-8 animate-spin" /></div>;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-bold">Moderacion de Servicios</h1>
          <span className="text-sm text-muted-foreground">{filtered.length} servicios</span>
          <ExportButton data={filtered} columns={exportColumns} filename="servicios" pdfTitle="Servicios" />
        </div>
        <div className="flex items-center gap-2">
          {counts.pending_review > 0 && (
            <Badge className="bg-blue-100 text-blue-800 gap-1">
              <Clock className="h-3 w-3" />
              {counts.pending_review} pendiente{counts.pending_review !== 1 ? 's' : ''}
            </Badge>
          )}
          {deletionRequests.length > 0 && (
            <Badge className="bg-red-100 text-red-800 gap-1">
              <AlertTriangle className="h-3 w-3" />
              {deletionRequests.length} solicitud{deletionRequests.length !== 1 ? 'es' : ''} de eliminacion
            </Badge>
          )}
        </div>
      </div>
      <Tabs value={tab} onValueChange={(v) => { setTab(v); setPage(1); }}>
        <TabsList>
          {statusTabs.map((s) => (
            <TabsTrigger key={s} value={s} className="relative">
              {tabLabels[s]}
              {s === 'pending_review' && counts.pending_review > 0 ? (
                <span className="ml-1.5 inline-flex items-center justify-center h-5 w-5 rounded-full bg-blue-500 text-white text-[10px] font-bold">
                  {counts[s]}
                </span>
              ) : s === 'needs_revision' && counts.needs_revision > 0 ? (
                <span className="ml-1.5 inline-flex items-center justify-center h-5 w-5 rounded-full bg-orange-500 text-white text-[10px] font-bold">
                  {counts[s]}
                </span>
              ) : s === 'deletion' && deletionRequests.length > 0 ? (
                <span className="ml-1.5 inline-flex items-center justify-center h-5 w-5 rounded-full bg-red-500 text-white text-[10px] font-bold">
                  {counts[s]}
                </span>
              ) : (
                <span className="ml-1.5 text-muted-foreground">{counts[s]}</span>
              )}
            </TabsTrigger>
          ))}
        </TabsList>
        <div className="flex flex-wrap items-center gap-3 mt-4">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Buscar por titulo o proveedor..."
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }}
              className="pl-9"
            />
          </div>
          <Select value={categoryFilter} onValueChange={(v) => { setCategoryFilter(v); setPage(1); }}>
            <SelectTrigger className="w-[180px]">
              <SelectValue placeholder="Categoria" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Todas las categorias</SelectItem>
              {categories.map((c) => (
                <SelectItem key={c.slug} value={c.slug}>{c.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={zoneFilter} onValueChange={(v) => { setZoneFilter(v); setPage(1); }}>
            <SelectTrigger className="w-[180px]">
              <SelectValue placeholder="Zona" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Todas las zonas</SelectItem>
              {zones.map((z) => (
                <SelectItem key={z.slug} value={z.slug}>{z.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <TabsContent value={tab} className="mt-4">
          {tab === 'pending_review' ? (
            <div className="space-y-4">
              {filtered.length === 0 ? (
                <div className="text-center text-muted-foreground py-8 border rounded-md">No hay servicios pendientes de revision</div>
              ) : filtered.map(s => {
                const cat = categoryMap[s.category];
                return (
                  <div key={s.id} className="border rounded-lg p-4 space-y-3">
                    <div className="flex items-start justify-between">
                      <div>
                        <h3 className="font-medium">{s.title}</h3>
                        <p className="text-sm text-muted-foreground">
                          {cat?.label} · ${s.base_price.toLocaleString()} {s.price_unit} · Proveedor: {s.provider?.full_name || 'N/A'}
                        </p>
                        <p className="text-xs text-muted-foreground mt-1">
                          Creado: {new Date(s.created_at).toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' })}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <Button size="sm" variant="outline" className="h-7 w-7 p-0" title="Ver detalle" onClick={() => setPreview(s)}>
                          <Eye className="h-3 w-3" />
                        </Button>
                        <Badge className={statusColors['pending_review']}>Pendiente</Badge>
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <Button size="sm" className="gap-1 bg-green-600 hover:bg-green-700" onClick={() => handleApprove(s)}>
                        <CheckCircle className="h-3 w-3" /> Aprobar
                      </Button>
                      <Button size="sm" variant="outline" className="gap-1 border-orange-300 text-orange-700 hover:bg-orange-50" onClick={() => { setRevisionService(s); setRevisionNotes(''); }}>
                        <AlertTriangle className="h-3 w-3" /> Solicitar Ajustes
                      </Button>
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <Button size="sm" variant="destructive" className="gap-1">
                            <XCircle className="h-3 w-3" /> Rechazar
                          </Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle>Rechazar servicio</AlertDialogTitle>
                            <AlertDialogDescription>
                              Esto rechazara el servicio &quot;{s.title}&quot; y sera archivado. El proveedor recibira una notificacion.
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <Textarea
                            placeholder="Razon del rechazo (opcional)..."
                            value={rejectNotes}
                            onChange={(e) => setRejectNotes(e.target.value)}
                            className="min-h-[80px]"
                          />
                          <AlertDialogFooter>
                            <AlertDialogCancel onClick={() => setRejectNotes('')}>Cancelar</AlertDialogCancel>
                            <AlertDialogAction onClick={() => { handleReject(s, rejectNotes); }} className="bg-red-600 hover:bg-red-700">
                              Rechazar
                            </AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : tab === 'deletion' ? (
            <div className="space-y-4">
              {deletionRequests.length === 0 ? (
                <div className="text-center text-muted-foreground py-8 border rounded-md">No hay solicitudes de eliminacion pendientes</div>
              ) : deletionRequests.map(s => {
                const cat = categoryMap[s.category];
                return (
                  <div key={s.id} className="border rounded-lg p-4 space-y-3">
                    <div className="flex items-start justify-between">
                      <div>
                        <h3 className="font-medium">{s.title}</h3>
                        <p className="text-sm text-muted-foreground">
                          {cat?.label} · ${s.base_price.toLocaleString()} {s.price_unit} · Proveedor: {s.provider?.full_name || 'N/A'}
                        </p>
                        {s.deletion_requested_at && (
                          <p className="text-xs text-muted-foreground mt-1">
                            Solicitado: {new Date(s.deletion_requested_at).toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' })}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <Button size="sm" variant="outline" className="h-7 w-7 p-0" title="Ver detalle" onClick={() => setPreview(s)}>
                          <Eye className="h-3 w-3" />
                        </Button>
                        <Badge className={statusColors[s.status]}>{s.status}</Badge>
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <Button size="sm" variant="destructive" className="gap-1">
                            <Trash2 className="h-3 w-3" /> Aprobar eliminacion
                          </Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle>Confirmar eliminacion</AlertDialogTitle>
                            <AlertDialogDescription>
                              Esto archivara el servicio &quot;{s.title}&quot; permanentemente. El proveedor no podra reactivarlo.
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>Cancelar</AlertDialogCancel>
                            <AlertDialogAction onClick={() => handleApproveDeletion(s)} className="bg-red-600 hover:bg-red-700">
                              Confirmar
                            </AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                      <Button size="sm" variant="outline" className="gap-1" onClick={() => handleRejectDeletion(s)}>
                        <XCircle className="h-3 w-3" /> Rechazar solicitud
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <>
            <div className="rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="cursor-pointer select-none" onClick={() => handleSort('title')}>
                      <div className="flex items-center">Titulo{sortIcon('title')}</div>
                    </TableHead>
                    <TableHead>Proveedor</TableHead>
                    <TableHead>Categoria</TableHead>
                    <TableHead>Zona(s)</TableHead>
                    <TableHead className="cursor-pointer select-none" onClick={() => handleSort('base_price')}>
                      <div className="flex items-center">Precio{sortIcon('base_price')}</div>
                    </TableHead>
                    <TableHead>Estado</TableHead>
                    <TableHead className="cursor-pointer select-none" onClick={() => handleSort('avg_rating')}>
                      <div className="flex items-center">Rating{sortIcon('avg_rating')}</div>
                    </TableHead>
                    <TableHead className="cursor-pointer select-none" onClick={() => handleSort('created_at')}>
                      <div className="flex items-center">Creado{sortIcon('created_at')}</div>
                    </TableHead>
                    <TableHead>Acciones</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {paginated.length === 0 ? (
                    <TableRow><TableCell colSpan={9} className="text-center text-muted-foreground py-8">No hay servicios</TableCell></TableRow>
                  ) : paginated.map((s) => {
                    const cat = categoryMap[s.category];
                    const displayZones = s.zones.slice(0, 2);
                    const extraZones = s.zones.length - 2;
                    return (
                      <TableRow key={s.id}>
                        <TableCell className="font-medium">
                          {s.title}
                          {s.deletion_requested && <Badge className="ml-2 bg-red-100 text-red-800 text-[10px]">Eliminacion solicitada</Badge>}
                        </TableCell>
                        <TableCell className="text-sm">{s.provider?.full_name || 'N/A'}</TableCell>
                        <TableCell><Badge className={cat?.color} variant="secondary">{cat?.label}</Badge></TableCell>
                        <TableCell>
                          <div className="flex flex-wrap gap-1">
                            {displayZones.map(z => (
                              <Badge key={z} variant="outline" className="text-xs">{getZoneLabel(z)}</Badge>
                            ))}
                            {extraZones > 0 && <Badge variant="outline" className="text-xs">+{extraZones}</Badge>}
                          </div>
                        </TableCell>
                        <TableCell>${s.base_price.toLocaleString()} {s.price_unit}</TableCell>
                        <TableCell><Badge className={statusColors[s.status]}>{s.status}</Badge></TableCell>
                        <TableCell><div className="flex items-center gap-1"><Star className="h-3 w-3 fill-yellow-400 text-yellow-400" />{s.avg_rating}</div></TableCell>
                        <TableCell className="text-sm text-muted-foreground">{new Date(s.created_at).toLocaleDateString('es-MX')}</TableCell>
                        <TableCell>
                          <div className="flex gap-1">
                            <Button size="sm" variant="ghost" className="h-7 w-7 p-0" title="Ver detalle" onClick={() => setPreview(s)}>
                              <Eye className="h-3 w-3" />
                            </Button>
                            <Button size="sm" variant="ghost" className="h-7 w-7 p-0" title="Editar" asChild>
                              <Link href={`/dashboard/servicios/${s.id}/editar`}><Pencil className="h-3 w-3" /></Link>
                            </Button>
                            <Button size="sm" variant="ghost" className="h-7 w-7 p-0" title="Comentarios" onClick={() => setCommentService(s)}>
                              <MessageSquare className="h-3 w-3 text-deep-purple" />
                            </Button>
                            <Button size="sm" variant="ghost" className="h-7 w-7 p-0" title="Activar" onClick={() => handleAction(s.id, 'active', s.title)}><CheckCircle className="h-3 w-3 text-green-600" /></Button>
                            <Button size="sm" variant="ghost" className="h-7 w-7 p-0" title="Pausar" onClick={() => handleAction(s.id, 'paused', s.title)}><Pause className="h-3 w-3 text-yellow-600" /></Button>
                            <Button size="sm" variant="ghost" className="h-7 w-7 p-0" title="Archivar" onClick={() => handleAction(s.id, 'archived', s.title)}><Archive className="h-3 w-3 text-red-600" /></Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
            <PaginationControls currentPage={page} totalItems={filtered.length} pageSize={PAGE_SIZE} onPageChange={setPage} />
            </>
          )}
        </TabsContent>
      </Tabs>

      {/* Revision Dialog */}
      <Dialog open={!!revisionService} onOpenChange={(open) => { if (!open) { setRevisionService(null); setRevisionNotes(''); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Solicitar ajustes</DialogTitle>
            <DialogDescription>
              Describe los ajustes necesarios para &quot;{revisionService?.title}&quot;. El proveedor recibira estas notas y podra corregir su servicio.
            </DialogDescription>
          </DialogHeader>
          <Textarea
            placeholder="Describe que debe corregir el proveedor (minimo 10 caracteres)..."
            value={revisionNotes}
            onChange={(e) => setRevisionNotes(e.target.value)}
            className="min-h-[120px]"
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => { setRevisionService(null); setRevisionNotes(''); }}>Cancelar</Button>
            <Button
              className="bg-orange-600 hover:bg-orange-700"
              disabled={revisionNotes.trim().length < 10}
              onClick={handleRequestRevision}
            >
              Solicitar Ajustes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Preview Dialog */}
      <Dialog open={!!preview} onOpenChange={(open) => !open && setPreview(null)}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          {preview && (() => {
            const cat = categoryMap[preview.category];
            return (
              <>
                <DialogHeader>
                  <DialogTitle>{preview.title}</DialogTitle>
                  <DialogDescription>
                    {cat?.label} · ${preview.base_price.toLocaleString()} {preview.price_unit} · Proveedor: {preview.provider?.full_name || 'N/A'}
                  </DialogDescription>
                </DialogHeader>

                {(preview.images?.length > 0 || preview.videos?.length > 0) && (
                  <MediaGallery images={preview.images || []} videos={preview.videos || []} title={preview.title} />
                )}

                <div className="space-y-4">
                  {preview.description && (
                    <div>
                      <h4 className="text-sm font-medium mb-1">Descripcion</h4>
                      <p className="text-sm text-muted-foreground">{preview.description}</p>
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-3 text-sm">
                    <div className="p-3 rounded-lg bg-muted">
                      <span className="text-muted-foreground">Estado</span>
                      <p><Badge className={statusColors[preview.status]}>{preview.status}</Badge></p>
                    </div>
                    <div className="p-3 rounded-lg bg-muted">
                      <span className="text-muted-foreground">Invitados</span>
                      <p className="font-medium">{preview.min_guests} - {preview.max_guests}</p>
                    </div>
                    {preview.price_unit === 'por hora' && (
                      <div className="p-3 rounded-lg bg-muted">
                        <span className="text-muted-foreground">Horas</span>
                        <p className="font-medium">{preview.min_hours || 1} - {preview.max_hours || 12}h</p>
                      </div>
                    )}
                    <div className="p-3 rounded-lg bg-muted">
                      <span className="text-muted-foreground">Rating</span>
                      <p className="font-medium flex items-center gap-1"><Star className="h-3 w-3 fill-yellow-400 text-yellow-400" />{preview.avg_rating} ({preview.review_count})</p>
                    </div>
                    <div className="p-3 rounded-lg bg-muted">
                      <span className="text-muted-foreground">Vistas</span>
                      <p className="font-medium">{preview.view_count}</p>
                    </div>
                    <div className="p-3 rounded-lg bg-muted">
                      <span className="text-muted-foreground">Creado</span>
                      <p className="font-medium">{new Date(preview.created_at).toLocaleDateString('es-MX')}</p>
                    </div>
                  </div>

                  {preview.zones.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {preview.zones.map((z) => <Badge key={z} variant="outline"><MapPin className="h-3 w-3 mr-1" />{z}</Badge>)}
                    </div>
                  )}

                  {preview.extras && preview.extras.length > 0 && (
                    <div>
                      <h4 className="text-sm font-medium mb-2">Extras ({preview.extras.length})</h4>
                      <div className="space-y-1">
                        {preview.extras.map(ex => (
                          <div key={ex.id} className="flex justify-between text-sm p-2 rounded bg-muted">
                            <span>{ex.name} <span className="text-muted-foreground">({ex.price_type === 'fixed' ? 'fijo' : ex.price_type === 'per_hour' ? 'por hora' : 'por persona'})</span></span>
                            <span className="font-medium">${ex.price.toLocaleString()}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {preview.deletion_requested && (
                    <div className="p-3 rounded-lg bg-red-50 border border-red-200">
                      <p className="text-sm text-red-700 font-medium">Eliminacion solicitada</p>
                      {preview.deletion_requested_at && (
                        <p className="text-xs text-red-600 mt-1">
                          {new Date(preview.deletion_requested_at).toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' })}
                        </p>
                      )}
                    </div>
                  )}

                  <div className="flex gap-2 pt-2">
                    <Button size="sm" asChild>
                      <Link href={`/dashboard/servicios/${preview.id}/editar`}><Pencil className="h-3 w-3 mr-1" /> Editar</Link>
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => { handleAction(preview.id, preview.status === 'active' ? 'paused' : 'active', preview.title); setPreview(null); }}>
                      {preview.status === 'active' ? <><Pause className="h-3 w-3 mr-1" /> Pausar</> : <><CheckCircle className="h-3 w-3 mr-1" /> Activar</>}
                    </Button>
                  </div>
                </div>
              </>
            );
          })()}
        </DialogContent>
      </Dialog>

      {/* Service Comments Dialog */}
      <ServiceCommentDialog
        serviceId={commentService?.id || null}
        serviceTitle={commentService?.title || ''}
        open={!!commentService}
        onOpenChange={(o) => !o && setCommentService(null)}
      />
    </div>
  );
}
