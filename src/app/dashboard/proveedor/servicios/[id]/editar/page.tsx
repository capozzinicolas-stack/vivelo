'use client';

import { useState, useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useCatalog } from '@/providers/catalog-provider';
import { PRICE_UNITS } from '@/lib/constants';
import { useAuthContext } from '@/providers/auth-provider';
import { getServiceById, updateService, createExtra, updateExtra as updateExtraQuery, deleteExtra, getCancellationPolicies, getServiceTags, setServiceTags, resubmitServiceForReview } from '@/lib/supabase/queries';
import { uploadServiceMedia, deleteServiceMedia, validateFile, getMediaType } from '@/lib/supabase/storage';
import { generateServiceSku, generateExtraSku } from '@/lib/sku';
import { useToast } from '@/hooks/use-toast';
import { MediaUpload } from '@/components/media-upload';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { CategoryFieldsForm } from '@/components/services/category-fields-form';
import { ArrowLeft, Loader2, Plus, Trash2, ImagePlus, X, AlertTriangle, MessageSquare } from 'lucide-react';
import { ServiceCommentsPanel } from '@/components/dashboard/service-comments-panel';
import type { ServiceCategory, ServiceSubcategory, Extra, CancellationPolicy } from '@/types/database';
import Link from 'next/link';

export default function EditarServicioPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { user } = useAuthContext();
  const { toast } = useToast();
  const { categories, getSubcategoriesByCategory, getTagsByCategory, zones, getCategoryBySlug, getSubcategoryIcon, getCategoryCommissionRate } = useCatalog();

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('');
  const [subcategory, setSubcategory] = useState('');
  const [basePrice, setBasePrice] = useState('');
  const [priceUnit, setPriceUnit] = useState('por evento');
  const [minGuests, setMinGuests] = useState('1');
  const [maxGuests, setMaxGuests] = useState('');
  const [minHours, setMinHours] = useState('1');
  const [maxHours, setMaxHours] = useState('');
  const [selectedZones, setSelectedZones] = useState<string[]>([]);
  const [images, setImages] = useState<string[]>([]);
  const [videos, setVideos] = useState<string[]>([]);
  const [bufferBeforeMinutes, setBufferBeforeMinutes] = useState('0');
  const [bufferAfterMinutes, setBufferAfterMinutes] = useState('0');
  const [sku, setSku] = useState('');
  const [baseEventHours, setBaseEventHours] = useState('');
  const [categoryDetails, setCategoryDetails] = useState<Record<string, unknown>>({});
  const [serviceExtras, setServiceExtras] = useState<Extra[]>([]);
  const [newExtraName, setNewExtraName] = useState('');
  const [newExtraPrice, setNewExtraPrice] = useState('');
  const [newExtraPriceType, setNewExtraPriceType] = useState<'fixed' | 'per_person' | 'per_hour'>('fixed');
  const [newExtraMaxQty, setNewExtraMaxQty] = useState('');
  const [newExtraDependsGuests, setNewExtraDependsGuests] = useState(false);
  const [newExtraDependsHours, setNewExtraDependsHours] = useState(false);
  const [newExtraDescription, setNewExtraDescription] = useState('');
  const [newExtraImage, setNewExtraImage] = useState('');
  const [uploadingExtraImage, setUploadingExtraImage] = useState<string | null>(null);
  const [cancellationPolicies, setCancellationPolicies] = useState<CancellationPolicy[]>([]);
  const [cancellationPolicyId, setCancellationPolicyId] = useState('');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [serviceStatus, setServiceStatus] = useState('');
  const [adminNotes, setAdminNotes] = useState('');
  const [commentsOpen, setCommentsOpen] = useState(false);

  const isPerHour = priceUnit === 'por hora';
  const showMinMaxHours = isPerHour;

  const availableSubcategories = category
    ? getSubcategoriesByCategory(category)
    : [];

  useEffect(() => {
    Promise.all([
      getServiceById(id),
      getCancellationPolicies(),
      getServiceTags(id),
    ]).then(([s, policies, tagSlugs]) => {
      setCancellationPolicies(policies);
      setSelectedTags(tagSlugs);
      if (!s) return;
      // C4 FIX: Verify ownership — prevent IDOR (viewing/editing another provider's service)
      if (user && s.provider_id !== user.id) {
        toast({ title: 'No autorizado', description: 'Este servicio no te pertenece.', variant: 'destructive' });
        router.push('/dashboard/proveedor/servicios');
        return;
      }
      setTitle(s.title);
      setDescription(s.description);
      setCategory(s.category);
      setSubcategory(s.subcategory || '');
      setBasePrice(s.base_price.toString());
      setPriceUnit(s.price_unit);
      setMinGuests(s.min_guests.toString());
      setMaxGuests(s.max_guests.toString());
      setMinHours((s.min_hours || 1).toString());
      setMaxHours((s.max_hours || 12).toString());
      setSelectedZones(s.zones);
      setImages(s.images || []);
      setVideos(s.videos || []);
      setBufferBeforeMinutes((s.buffer_before_minutes || 0).toString());
      setBufferAfterMinutes((s.buffer_after_minutes || 0).toString());
      setSku(s.sku || '');
      setBaseEventHours(s.base_event_hours?.toString() || '');
      setCategoryDetails(s.category_details || {});
      setServiceExtras(s.extras || []);
      setCancellationPolicyId(s.cancellation_policy_id || '');
      setServiceStatus(s.status);
      setAdminNotes(s.admin_notes || '');
    }).finally(() => setLoading(false));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, user?.id]);

  const toggleZone = (zone: string) => {
    setSelectedZones((prev) => prev.includes(zone) ? prev.filter((z) => z !== zone) : [...prev, zone]);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    if (!title || !category || !basePrice) {
      toast({ title: 'Campos requeridos', description: 'Completa titulo, categoria y precio.', variant: 'destructive' });
      return;
    }
    if (!subcategory) {
      toast({ title: 'Campos requeridos', description: 'Selecciona una subcategoria.', variant: 'destructive' });
      return;
    }
    if (!maxGuests) {
      toast({ title: 'Campos requeridos', description: 'Completa el maximo de invitados.', variant: 'destructive' });
      return;
    }
    if (isPerHour && !maxHours) {
      toast({ title: 'Campos requeridos', description: 'Completa el maximo de horas.', variant: 'destructive' });
      return;
    }

    setSubmitting(true);
    try {
      const updateData: Parameters<typeof updateService>[1] = {
        title,
        description,
        category: category as ServiceCategory,
        subcategory: subcategory as ServiceSubcategory,
        base_price: parseFloat(basePrice),
        price_unit: priceUnit,
        min_guests: parseInt(minGuests) || 1,
        max_guests: parseInt(maxGuests),
        zones: selectedZones,
        images,
      };
      // Optional columns — only include if non-default to avoid errors if migration not applied
      const mh = parseFloat(minHours);
      const xh = parseFloat(maxHours);
      if (mh && mh !== 1) updateData.min_hours = mh;
      if (xh && xh !== 12) updateData.max_hours = xh;
      if (videos.length > 0) updateData.videos = videos;
      const bb = parseInt(bufferBeforeMinutes);
      const ba = parseInt(bufferAfterMinutes);
      if (bb) updateData.buffer_before_minutes = bb;
      if (ba) updateData.buffer_after_minutes = ba;
      if (sku) updateData.sku = sku;
      if (!isPerHour && baseEventHours) updateData.base_event_hours = parseFloat(baseEventHours);
      if (Object.keys(categoryDetails).length > 0) updateData.category_details = categoryDetails;
      if (cancellationPolicyId) updateData.cancellation_policy_id = cancellationPolicyId;
      await updateService(id, updateData);
      await setServiceTags(id, selectedTags);
      if (serviceStatus === 'needs_revision') {
        await resubmitServiceForReview(id, title);
        fetch(`/api/provider/services/${id}/submitted`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'resubmitted' }),
        }).catch(() => {});
        toast({ title: 'Servicio reenviado a revision', description: 'Un admin revisara tus cambios.' });
      } else {
        toast({ title: 'Servicio actualizado!' });
      }
      router.push('/dashboard/proveedor/servicios');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : JSON.stringify(err);
      console.error('Error updating service:', msg, err);
      toast({ title: 'Error', description: msg || 'No se pudo actualizar el servicio.', variant: 'destructive' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleExtraImageUpload = async (extraId: string, file: File) => {
    if (!user) return;
    const validationError = validateFile(file);
    if (validationError || getMediaType(file) !== 'image') {
      toast({ title: 'Solo se permiten imagenes (JPG, PNG, WebP)', variant: 'destructive' });
      return;
    }
    setUploadingExtraImage(extraId);
    try {
      const url = await uploadServiceMedia(user.id, file);
      await updateExtraQuery(extraId, { image: url });
      setServiceExtras(serviceExtras.map(e => e.id === extraId ? { ...e, image: url } : e));
    } catch {
      toast({ title: 'Error subiendo imagen', variant: 'destructive' });
    } finally {
      setUploadingExtraImage(null);
    }
  };

  const handleRemoveExtraImage = async (extraId: string, imageUrl: string) => {
    try { await deleteServiceMedia(imageUrl); } catch { /* continue */ }
    try {
      await updateExtraQuery(extraId, { image: '' });
      setServiceExtras(serviceExtras.map(e => e.id === extraId ? { ...e, image: null } : e));
    } catch {
      toast({ title: 'Error al eliminar imagen', variant: 'destructive' });
    }
  };

  const handleNewExtraImageUpload = async (file: File) => {
    if (!user) return;
    const validationError = validateFile(file);
    if (validationError || getMediaType(file) !== 'image') {
      toast({ title: 'Solo se permiten imagenes (JPG, PNG, WebP)', variant: 'destructive' });
      return;
    }
    setUploadingExtraImage('new');
    try {
      const url = await uploadServiceMedia(user.id, file);
      setNewExtraImage(url);
    } catch {
      toast({ title: 'Error subiendo imagen', variant: 'destructive' });
    } finally {
      setUploadingExtraImage(null);
    }
  };

  const handleAddExtra = async () => {
    if (!newExtraName || !newExtraPrice) {
      toast({ title: 'Completa nombre y precio del extra', variant: 'destructive' });
      return;
    }
    if (!newExtraMaxQty) {
      toast({ title: 'Campos requeridos', description: 'Completa la cantidad maxima del extra.', variant: 'destructive' });
      return;
    }
    try {
      const extraSku = sku ? generateExtraSku(sku, serviceExtras.length) : undefined;
      const created = await createExtra({
        service_id: id,
        name: newExtraName,
        description: newExtraDescription || undefined,
        price: parseFloat(newExtraPrice),
        price_type: newExtraPriceType,
        max_quantity: parseInt(newExtraMaxQty),
        sku: extraSku,
        depends_on_guests: newExtraDependsGuests,
        depends_on_hours: newExtraDependsHours,
        image: newExtraImage || undefined,
      });
      setServiceExtras([...serviceExtras, created]);
      setNewExtraName('');
      setNewExtraPrice('');
      setNewExtraPriceType('fixed');
      setNewExtraMaxQty('');
      setNewExtraDependsGuests(false);
      setNewExtraDependsHours(false);
      setNewExtraDescription('');
      setNewExtraImage('');
      toast({ title: 'Extra agregado!' });
    } catch {
      toast({ title: 'Error al agregar extra', variant: 'destructive' });
    }
  };

  const handleDeleteExtra = async (extraId: string) => {
    try {
      await deleteExtra(extraId);
      setServiceExtras(serviceExtras.filter(e => e.id !== extraId));
      toast({ title: 'Extra eliminado' });
    } catch {
      toast({ title: 'Error al eliminar extra', variant: 'destructive' });
    }
  };

  const handleUpdateExtra = async (extra: Extra, field: string, value: string | boolean) => {
    try {
      await updateExtraQuery(extra.id, { [field]: value });
      setServiceExtras(serviceExtras.map(e => e.id === extra.id ? { ...e, [field]: value } : e));
    } catch {
      toast({ title: 'Error al actualizar extra', variant: 'destructive' });
    }
  };

  if (loading) return <div className="flex justify-center py-16"><Loader2 className="h-8 w-8 animate-spin" /></div>;

  return (
    <div className="max-w-2xl space-y-6">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="sm" asChild><Link href="/dashboard/proveedor/servicios"><ArrowLeft className="h-4 w-4" /></Link></Button>
          <h1 className="text-2xl font-bold">Editar Servicio</h1>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={() => setCommentsOpen(true)}>
          <MessageSquare className="h-4 w-4 mr-2 text-deep-purple" />
          Comentarios del equipo
        </Button>
      </div>
      {serviceStatus === 'needs_revision' && adminNotes && (
        <div className="flex gap-3 p-4 rounded-lg border border-orange-300 bg-orange-50">
          <AlertTriangle className="h-5 w-5 text-orange-600 shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-medium text-orange-800">Un administrador ha solicitado ajustes en tu servicio</p>
            <p className="text-sm text-orange-700 mt-1">{adminNotes}</p>
            <p className="text-xs text-orange-600 mt-2">Revisa las notas, haz los cambios necesarios y guarda para reenviar a revision.</p>
          </div>
        </div>
      )}
      <form onSubmit={handleSubmit} className="space-y-6">
        <Card>
          <CardHeader><CardTitle>Informacion Basica</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <div><Label>Titulo *</Label><Input value={title} onChange={(e) => setTitle(e.target.value)} className="mt-1" /></div>
            <div><Label>Descripcion</Label><Textarea value={description} onChange={(e) => setDescription(e.target.value)} className="mt-1" rows={4} /></div>
            <div><Label>Categoria *</Label>
              <Select value={category} onValueChange={(v) => { setCategory(v); setSubcategory(''); setSelectedTags([]); }}>
                <SelectTrigger className="mt-1"><SelectValue /></SelectTrigger>
                <SelectContent>{categories.filter(c => c.is_active).map((c) => <SelectItem key={c.slug} value={c.slug}>{c.label}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            {availableSubcategories.length > 0 && (
              <div><Label>Subcategoria *</Label>
                <Select value={subcategory} onValueChange={setSubcategory}>
                  <SelectTrigger className="mt-1"><SelectValue placeholder="Seleccionar subcategoria" /></SelectTrigger>
                  <SelectContent>
                    {availableSubcategories.filter(s => s.is_active).map((s) => {
                      const SubIcon = getSubcategoryIcon(s.slug);
                      return <SelectItem key={s.slug} value={s.slug}><span className="flex items-center gap-2"><SubIcon className="h-4 w-4" />{s.label}</span></SelectItem>;
                    })}
                  </SelectContent>
                </Select>
              </div>
            )}
            {category && getTagsByCategory(category).length > 0 && (
              <div>
                <Label>Etiquetas</Label>
                <p className="text-xs text-muted-foreground mb-2">Selecciona las etiquetas que describen tu servicio</p>
                <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
                  {getTagsByCategory(category).map(tag => (
                    <label key={tag.slug} className="flex items-center gap-2 cursor-pointer">
                      <Checkbox
                        checked={selectedTags.includes(tag.slug)}
                        onCheckedChange={(checked) => {
                          setSelectedTags(prev => checked ? [...prev, tag.slug] : prev.filter(t => t !== tag.slug));
                        }}
                      />
                      <span className="text-sm">{tag.label}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}
            {sku && (
              <div>
                <Label>SKU</Label>
                <div className="flex items-center gap-2 mt-1">
                  <Input value={sku} readOnly className="bg-muted font-mono" />
                  <Button type="button" variant="outline" size="sm" onClick={() => setSku(generateServiceSku(getCategoryBySlug(category)?.sku_prefix || 'XX'))}>Regenerar</Button>
                </div>
              </div>
            )}
            <div className="grid grid-cols-2 gap-4">
              <div><Label>Precio Base *</Label><Input type="number" value={basePrice} onChange={(e) => setBasePrice(e.target.value)} className="mt-1" /></div>
              <div><Label>Unidad de Precio *</Label>
                <Select value={priceUnit} onValueChange={setPriceUnit}>
                  <SelectTrigger className="mt-1"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {PRICE_UNITS.map((u) => <SelectItem key={u.value} value={u.value}>{u.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
            {category && basePrice && parseFloat(basePrice) > 0 && (() => {
              const rate = getCategoryCommissionRate(category);
              const pct = (rate * 100).toFixed(0);
              const amount = Math.round(parseFloat(basePrice) * rate * 100) / 100;
              return (
                <div className="flex items-center">
                  <span className="inline-flex items-center gap-1.5 bg-deep-purple/10 text-deep-purple text-sm px-3 py-1.5 rounded-full font-medium">
                    Comisión Vivelo ({pct}%): ${amount.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                </div>
              );
            })()}
            <div className="grid grid-cols-2 gap-4">
              <div><Label>Min. Invitados</Label><Input type="number" value={minGuests} onChange={(e) => setMinGuests(e.target.value)} className="mt-1" /></div>
              <div><Label>Max. Invitados *</Label><Input type="number" value={maxGuests} onChange={(e) => setMaxGuests(e.target.value)} placeholder="Ej: 100" className="mt-1" /></div>
            </div>
            {showMinMaxHours && (
              <div className="grid grid-cols-2 gap-4">
                <div><Label>Min. Horas</Label><Input type="number" step="0.5" value={minHours} onChange={(e) => setMinHours(e.target.value)} className="mt-1" /></div>
                <div><Label>Max. Horas *</Label><Input type="number" step="0.5" value={maxHours} onChange={(e) => setMaxHours(e.target.value)} placeholder="Ej: 12" className="mt-1" /></div>
              </div>
            )}
            {!isPerHour && (
              <div>
                <Label>Duracion base del servicio (horas)</Label>
                <Input type="number" step="0.5" min="0.5" value={baseEventHours} onChange={(e) => setBaseEventHours(e.target.value)} placeholder="Ej: 5" className="mt-1 max-w-[200px]" />
                <p className="text-xs text-muted-foreground mt-1">Si se define, el horario de fin se calcula automaticamente al reservar.</p>
              </div>
            )}
          </CardContent>
        </Card>

        {category && (
          <CategoryFieldsForm
            category={category}
            values={categoryDetails}
            onChange={setCategoryDetails}
          />
        )}

        <Card>
          <CardHeader><CardTitle>Tiempos de Preparacion</CardTitle></CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground mb-4">Tiempo adicional antes y despues del evento para montaje y desmontaje.</p>
            <div className="grid grid-cols-2 gap-4">
              <div><Label>Minutos antes</Label><Input type="number" min="0" step="1" value={bufferBeforeMinutes} onChange={(e) => setBufferBeforeMinutes(e.target.value)} placeholder="Ej: 60" className="mt-1" /></div>
              <div><Label>Minutos despues</Label><Input type="number" min="0" step="1" value={bufferAfterMinutes} onChange={(e) => setBufferAfterMinutes(e.target.value)} placeholder="Ej: 30" className="mt-1" /></div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Fotos y Videos</CardTitle>
            <p className="text-sm text-muted-foreground">Sube hasta 5 imagenes y 2 videos</p>
          </CardHeader>
          <CardContent>
            {user && (
              <MediaUpload
                userId={user.id}
                images={images}
                videos={videos}
                onImagesChange={setImages}
                onVideosChange={setVideos}
                maxImages={5}
                maxVideos={2}
              />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Zonas de Servicio</CardTitle></CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
              {zones.filter(z => z.is_active).map((z) => (
                <label key={z.slug} className="flex items-center gap-2 cursor-pointer">
                  <Checkbox checked={selectedZones.includes(z.label)} onCheckedChange={() => toggleZone(z.label)} />
                  <span className="text-sm">{z.label}</span>
                </label>
              ))}
            </div>
          </CardContent>
        </Card>

        {cancellationPolicies.length > 0 && (
          <Card>
            <CardHeader><CardTitle>Politica de Cancelacion</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <div>
                <Label>Politica</Label>
                <Select value={cancellationPolicyId} onValueChange={setCancellationPolicyId}>
                  <SelectTrigger className="mt-1"><SelectValue placeholder="Seleccionar politica" /></SelectTrigger>
                  <SelectContent>
                    {cancellationPolicies.map(p => (
                      <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {cancellationPolicyId && (() => {
                const selected = cancellationPolicies.find(p => p.id === cancellationPolicyId);
                if (!selected) return null;
                return (
                  <div className="space-y-2">
                    {selected.description && <p className="text-sm text-muted-foreground">{selected.description}</p>}
                    <div className="space-y-1">
                      {selected.rules
                        .sort((a, b) => b.min_hours - a.min_hours)
                        .map((r, i) => {
                          const minLabel = r.min_hours >= 24 ? `${Math.round(r.min_hours / 24)} dias` : `${r.min_hours}h`;
                          const desc = r.max_hours === null
                            ? `Mas de ${minLabel} antes`
                            : `${minLabel} - ${r.max_hours >= 24 ? `${Math.round(r.max_hours / 24)} dias` : `${r.max_hours}h`} antes`;
                          return (
                            <div key={i} className={`flex justify-between p-2 rounded text-sm ${r.refund_percent === 0 ? 'bg-red-50' : 'bg-muted'}`}>
                              <span>{desc}</span>
                              <span className="font-medium">{r.refund_percent}% reembolso</span>
                            </div>
                          );
                        })}
                    </div>
                  </div>
                );
              })()}
            </CardContent>
          </Card>
        )}

        <Button type="submit" size="lg" className={`w-full ${serviceStatus === 'needs_revision' ? 'bg-orange-600 hover:bg-orange-700' : ''}`} disabled={submitting}>
          {submitting ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Guardando...</> : serviceStatus === 'needs_revision' ? 'Guardar y Reenviar a Revision' : 'Guardar Cambios'}
        </Button>
      </form>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle>Extras del Servicio</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {serviceExtras.length === 0 && <p className="text-sm text-muted-foreground text-center py-2">Sin extras</p>}
          {serviceExtras.map((extra) => (
            <div key={extra.id} className="space-y-2 p-3 border rounded-lg">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  {extra.image && (
                    <div className="relative w-12 h-12 rounded overflow-hidden border shrink-0">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={extra.image} alt={extra.name} className="w-full h-full object-cover" />
                      <Button type="button" variant="destructive" size="icon" className="absolute top-0 right-0 h-4 w-4" onClick={() => handleRemoveExtraImage(extra.id, extra.image!)} aria-label="Eliminar imagen"><X className="h-2.5 w-2.5" /></Button>
                    </div>
                  )}
                  <div>
                    <span className="font-medium">{extra.name}</span>
                    {extra.sku && <span className="text-xs text-muted-foreground ml-2 font-mono">{extra.sku}</span>}
                    {extra.description && <p className="text-xs text-muted-foreground">{extra.description}</p>}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold">${extra.price}</span>
                  <span className="text-xs text-muted-foreground">
                    {extra.price_type === 'fixed' ? 'Fijo' : extra.price_type === 'per_person' ? 'Por persona' : 'Por hora'}
                  </span>
                  <span className="text-xs text-muted-foreground">max: {extra.max_quantity}</span>
                  <Button type="button" variant="ghost" size="sm" onClick={() => handleDeleteExtra(extra.id)}><Trash2 className="h-4 w-4 text-red-500" /></Button>
                </div>
              </div>
              {!extra.image && (
                <label className="flex items-center gap-2 cursor-pointer text-xs text-muted-foreground hover:text-foreground transition-colors">
                  {uploadingExtraImage === extra.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ImagePlus className="h-3.5 w-3.5" />}
                  <span>{uploadingExtraImage === extra.id ? 'Subiendo...' : 'Agregar foto'}</span>
                  <input type="file" className="hidden" accept="image/jpeg,image/png,image/webp" onChange={(e) => { if (e.target.files?.[0]) handleExtraImageUpload(extra.id, e.target.files[0]); e.target.value = ''; }} disabled={uploadingExtraImage === extra.id} />
                </label>
              )}
              <div className="space-y-2">
                <p className="text-xs text-muted-foreground">Elige la siguiente opcion solo en caso de que tu extra este atado a la cantidad contratada del servicio principal.</p>
                <div className="flex flex-wrap gap-4">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <Checkbox checked={extra.depends_on_guests} onCheckedChange={(v) => handleUpdateExtra(extra, 'depends_on_guests', !!v)} />
                    <span className="text-sm">Min. cantidad = invitados</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <Checkbox checked={extra.depends_on_hours} onCheckedChange={(v) => handleUpdateExtra(extra, 'depends_on_hours', !!v)} />
                    <span className="text-sm">Min. cantidad = horas</span>
                  </label>
                </div>
              </div>
            </div>
          ))}

          <div className="border-t pt-4 space-y-3">
            <p className="text-sm font-medium">Agregar nuevo extra</p>
            <Input placeholder="Nombre" value={newExtraName} onChange={(e) => setNewExtraName(e.target.value)} />
            <div className="relative">
              <Input placeholder="Descripcion breve (opcional)" value={newExtraDescription} onChange={(e) => { if (e.target.value.length <= 150) setNewExtraDescription(e.target.value); }} />
              <span className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">{newExtraDescription.length}/150</span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <Input type="number" placeholder="Precio" value={newExtraPrice} onChange={(e) => setNewExtraPrice(e.target.value)} />
              <Select value={newExtraPriceType} onValueChange={(v: 'fixed' | 'per_person' | 'per_hour') => setNewExtraPriceType(v)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="fixed">Fijo</SelectItem>
                  <SelectItem value="per_person">Por persona</SelectItem>
                  <SelectItem value="per_hour">Por hora</SelectItem>
                </SelectContent>
              </Select>
              <Input type="number" placeholder="Max cant. *" value={newExtraMaxQty} onChange={(e) => setNewExtraMaxQty(e.target.value)} />
            </div>
            <div>
              <Label className="text-xs">Foto del extra (opcional)</Label>
              {newExtraImage ? (
                <div className="relative mt-1 w-24 h-24 rounded-lg overflow-hidden border">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={newExtraImage} alt="Extra" className="w-full h-full object-cover" />
                  <Button type="button" variant="destructive" size="icon" className="absolute top-1 right-1 h-5 w-5" onClick={async () => { try { await deleteServiceMedia(newExtraImage); } catch { /* continue */ } setNewExtraImage(''); }} aria-label="Eliminar imagen"><X className="h-3 w-3" /></Button>
                </div>
              ) : (
                <label className="mt-1 flex items-center gap-2 cursor-pointer text-sm text-muted-foreground hover:text-foreground transition-colors">
                  {uploadingExtraImage === 'new' ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImagePlus className="h-4 w-4" />}
                  <span>{uploadingExtraImage === 'new' ? 'Subiendo...' : 'Agregar foto'}</span>
                  <input type="file" className="hidden" accept="image/jpeg,image/png,image/webp" onChange={(e) => { if (e.target.files?.[0]) handleNewExtraImageUpload(e.target.files[0]); e.target.value = ''; }} disabled={uploadingExtraImage === 'new'} />
                </label>
              )}
            </div>
            <div className="space-y-2">
              <p className="text-xs text-muted-foreground">Elige la siguiente opcion solo en caso de que tu extra este atado a la cantidad contratada del servicio principal.</p>
              <div className="flex flex-wrap gap-4">
                <label className="flex items-center gap-2 cursor-pointer">
                  <Checkbox checked={newExtraDependsGuests} onCheckedChange={(v) => setNewExtraDependsGuests(!!v)} />
                  <span className="text-sm">Min. cantidad = invitados</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <Checkbox checked={newExtraDependsHours} onCheckedChange={(v) => setNewExtraDependsHours(!!v)} />
                  <span className="text-sm">Min. cantidad = horas</span>
                </label>
              </div>
            </div>
            <Button type="button" variant="outline" onClick={handleAddExtra}><Plus className="h-4 w-4 mr-1" />Agregar Extra</Button>
          </div>
        </CardContent>
      </Card>

      <ServiceCommentsPanel
        serviceId={id}
        serviceTitle={title || 'Servicio'}
        open={commentsOpen}
        onOpenChange={setCommentsOpen}
      />
    </div>
  );
}
