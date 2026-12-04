'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useCatalog } from '@/providers/catalog-provider';
import { PRICE_UNITS } from '@/lib/constants';
import { useAuthContext } from '@/providers/auth-provider';
import { createService, getCancellationPolicies, setServiceTags, notifyAdminsOfNewService } from '@/lib/supabase/queries';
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
import { Plus, Trash2, Loader2, ImagePlus, X } from 'lucide-react';
import type { ServiceCategory, ServiceSubcategory, CancellationPolicy } from '@/types/database';

interface ExtraInput { name: string; description: string; price: string; price_type: 'fixed' | 'per_person' | 'per_hour'; max_quantity: string; sku: string; depends_on_guests: boolean; depends_on_hours: boolean; image: string; }

export default function NuevoServicioPage() {
  const router = useRouter();
  const { user } = useAuthContext();
  const { toast } = useToast();
  const { categories, getSubcategoriesByCategory, getTagsByCategory, zones, getCategoryBySlug, getSubcategoryIcon, getCategoryCommissionRate } = useCatalog();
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
  const [extras, setExtras] = useState<ExtraInput[]>([]);
  const [images, setImages] = useState<string[]>([]);
  const [videos, setVideos] = useState<string[]>([]);
  const [bufferBeforeMinutes, setBufferBeforeMinutes] = useState('0');
  const [bufferAfterMinutes, setBufferAfterMinutes] = useState('0');
  const [sku, setSku] = useState('');
  const [baseEventHours, setBaseEventHours] = useState('');
  const [categoryDetails, setCategoryDetails] = useState<Record<string, unknown>>({});
  const [cancellationPolicies, setCancellationPolicies] = useState<CancellationPolicy[]>([]);
  const [cancellationPolicyId, setCancellationPolicyId] = useState('');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [uploadingExtraImage, setUploadingExtraImage] = useState<number | null>(null);

  useEffect(() => {
    getCancellationPolicies().then(policies => {
      setCancellationPolicies(policies);
      // Pre-select provider's default or first policy
      const defaultPolicy = user?.default_cancellation_policy_id
        ? policies.find(p => p.id === user.default_cancellation_policy_id)
        : policies[0];
      if (defaultPolicy) setCancellationPolicyId(defaultPolicy.id);
    }).catch(() => {});
  }, [user]);

  const isPerHour = priceUnit === 'por hora';
  const showMinMaxHours = isPerHour;

  const toggleZone = (zone: string) => {
    setSelectedZones((prev) => prev.includes(zone) ? prev.filter((z) => z !== zone) : [...prev, zone]);
  };

  const availableSubcategories = category
    ? getSubcategoriesByCategory(category)
    : [];

  const handleCategoryChange = (val: string) => {
    setCategory(val);
    setSubcategory('');
    setSelectedTags([]);
    setCategoryDetails({});
    const catInfo = getCategoryBySlug(val);
    const newSku = generateServiceSku(catInfo?.sku_prefix || 'XX');
    setSku(newSku);
    setExtras(prev => prev.map((ex, i) => ({ ...ex, sku: generateExtraSku(newSku, i) })));
  };

  const addExtra = () => {
    const newSku = sku ? generateExtraSku(sku, extras.length) : '';
    setExtras([...extras, { name: '', description: '', price: '', price_type: 'fixed', max_quantity: '', sku: newSku, depends_on_guests: false, depends_on_hours: false, image: '' }]);
  };
  const removeExtra = (i: number) => setExtras(extras.filter((_, idx) => idx !== i));
  const updateExtra = (i: number, field: keyof ExtraInput, value: string | boolean) => {
    const updated = [...extras];
    updated[i] = { ...updated[i], [field]: value };
    setExtras(updated);
  };

  const handleExtraImageUpload = async (index: number, file: File) => {
    if (!user) return;
    const validationError = validateFile(file);
    if (validationError || getMediaType(file) !== 'image') {
      toast({ title: 'Solo se permiten imagenes (JPG, PNG, WebP)', variant: 'destructive' });
      return;
    }
    setUploadingExtraImage(index);
    try {
      const url = await uploadServiceMedia(user.id, file);
      updateExtra(index, 'image', url);
    } catch {
      toast({ title: 'Error subiendo imagen', variant: 'destructive' });
    } finally {
      setUploadingExtraImage(null);
    }
  };

  const handleRemoveExtraImage = async (index: number) => {
    const imageUrl = extras[index].image;
    if (imageUrl) {
      try { await deleteServiceMedia(imageUrl); } catch { /* continue */ }
    }
    updateExtra(index, 'image', '');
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
    const extrasWithData = extras.filter(ex => ex.name && ex.price);
    if (extrasWithData.some(ex => !ex.max_quantity)) {
      toast({ title: 'Campos requeridos', description: 'Completa la cantidad maxima de todos los extras.', variant: 'destructive' });
      return;
    }

    setSubmitting(true);
    try {
      const created = await createService(
        {
          provider_id: user.id,
          title,
          description,
          category: category as ServiceCategory,
          subcategory: subcategory as ServiceSubcategory,
          base_price: parseFloat(basePrice),
          price_unit: priceUnit,
          min_guests: parseInt(minGuests) || 1,
          max_guests: parseInt(maxGuests),
          min_hours: parseFloat(minHours) || 1,
          max_hours: parseFloat(maxHours),
          zones: selectedZones,
          images,
          videos,
          buffer_before_minutes: parseInt(bufferBeforeMinutes) || 0,
          buffer_after_minutes: parseInt(bufferAfterMinutes) || 0,
          sku: sku || undefined,
          base_event_hours: !isPerHour && baseEventHours ? parseFloat(baseEventHours) : null,
          category_details: Object.keys(categoryDetails).length > 0 ? categoryDetails : undefined,
          cancellation_policy_id: cancellationPolicyId || undefined,
        },
        extras.filter(e => e.name && e.price).map(e => ({
          name: e.name,
          description: e.description || undefined,
          price: parseFloat(e.price),
          price_type: e.price_type,
          max_quantity: parseInt(e.max_quantity),
          sku: e.sku || undefined,
          depends_on_guests: e.depends_on_guests,
          depends_on_hours: e.depends_on_hours,
          image: e.image || undefined,
        }))
      );
      if (selectedTags.length > 0 && created?.id) {
        await setServiceTags(created.id, selectedTags);
      }
      notifyAdminsOfNewService(title).catch(() => {});
      if (created?.id) {
        // Gracias + evaluacion por WhatsApp si aplica (no bloquea)
        fetch(`/api/provider/services/${created.id}/submitted`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'created' }),
        }).catch(() => {});
      }
      toast({ title: 'Servicio enviado a revision', description: `"${title}" sera revisado por un administrador antes de publicarse.` });
      router.push('/dashboard/proveedor/servicios');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : JSON.stringify(err);
      console.error('Error creating service:', msg, err);
      toast({ title: 'Error', description: msg || 'No se pudo crear el servicio.', variant: 'destructive' });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-2xl space-y-6">
      <h1 className="text-2xl font-bold">Crear Nuevo Servicio</h1>
      <form onSubmit={handleSubmit} className="space-y-6">
        <Card>
          <CardHeader><CardTitle>Informacion Basica</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <div><Label>Titulo *</Label><Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Ej: Buffet Mexicano Premium" className="mt-1" /></div>
            <div><Label>Descripcion</Label><Textarea value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Describe tu servicio..." className="mt-1" rows={4} /></div>
            <div><Label>Categoria *</Label>
              <Select value={category} onValueChange={handleCategoryChange}>
                <SelectTrigger className="mt-1"><SelectValue placeholder="Seleccionar categoria" /></SelectTrigger>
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
                  <Button type="button" variant="outline" size="sm" onClick={() => { const newSku = generateServiceSku(getCategoryBySlug(category)?.sku_prefix || 'XX'); setSku(newSku); setExtras(prev => prev.map((ex, i) => ({ ...ex, sku: generateExtraSku(newSku, i) }))); }}>Regenerar</Button>
                </div>
              </div>
            )}
            <div className="grid grid-cols-2 gap-4">
              <div><Label>Precio Base *</Label><Input type="number" value={basePrice} onChange={(e) => setBasePrice(e.target.value)} placeholder="0.00" className="mt-1" /></div>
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
          <CardHeader>
            <CardTitle>Fotos y Videos</CardTitle>
            <p className="text-sm text-muted-foreground">Sube hasta 5 imagenes y 2 videos de tu servicio</p>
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

        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle>Extras</CardTitle>
            <Button type="button" variant="outline" size="sm" onClick={addExtra}><Plus className="h-4 w-4 mr-1" />Agregar</Button>
          </CardHeader>
          <CardContent className="space-y-4">
            {extras.length === 0 && <p className="text-sm text-muted-foreground text-center py-2">Sin extras por ahora</p>}
            {extras.map((ex, i) => (
              <div key={i} className="space-y-3 p-3 border rounded-lg">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium">Extra #{i + 1}{ex.sku && <span className="text-xs text-muted-foreground ml-2 font-mono">{ex.sku}</span>}</span>
                  <Button type="button" variant="ghost" size="sm" onClick={() => removeExtra(i)}><Trash2 className="h-4 w-4 text-red-500" /></Button>
                </div>
                <Input placeholder="Nombre" value={ex.name} onChange={(e) => updateExtra(i, 'name', e.target.value)} />
                <div className="relative">
                  <Input placeholder="Descripcion breve (opcional)" value={ex.description} onChange={(e) => { if (e.target.value.length <= 150) updateExtra(i, 'description', e.target.value); }} />
                  <span className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">{ex.description.length}/150</span>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <Input type="number" placeholder="Precio" value={ex.price} onChange={(e) => updateExtra(i, 'price', e.target.value)} />
                  <Select value={ex.price_type} onValueChange={(v) => updateExtra(i, 'price_type', v)}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="fixed">Fijo</SelectItem>
                      <SelectItem value="per_person">Por persona</SelectItem>
                      <SelectItem value="per_hour">Por hora</SelectItem>
                    </SelectContent>
                  </Select>
                  <Input type="number" placeholder="Max cant. *" value={ex.max_quantity} onChange={(e) => updateExtra(i, 'max_quantity', e.target.value)} />
                </div>
                <div>
                  <Label className="text-xs">Foto del extra (opcional)</Label>
                  {ex.image ? (
                    <div className="relative mt-1 w-24 h-24 rounded-lg overflow-hidden border">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={ex.image} alt="Extra" className="w-full h-full object-cover" />
                      <Button type="button" variant="destructive" size="icon" className="absolute top-1 right-1 h-5 w-5" onClick={() => handleRemoveExtraImage(i)} aria-label="Eliminar imagen"><X className="h-3 w-3" /></Button>
                    </div>
                  ) : (
                    <label className="mt-1 flex items-center gap-2 cursor-pointer text-sm text-muted-foreground hover:text-foreground transition-colors">
                      {uploadingExtraImage === i ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImagePlus className="h-4 w-4" />}
                      <span>{uploadingExtraImage === i ? 'Subiendo...' : 'Agregar foto'}</span>
                      <input type="file" className="hidden" accept="image/jpeg,image/png,image/webp" onChange={(e) => { if (e.target.files?.[0]) handleExtraImageUpload(i, e.target.files[0]); e.target.value = ''; }} disabled={uploadingExtraImage === i} />
                    </label>
                  )}
                </div>
                <div className="space-y-2">
                  <p className="text-xs text-muted-foreground">Elige la siguiente opcion solo en caso de que tu extra este atado a la cantidad contratada del servicio principal.</p>
                  <div className="flex flex-wrap gap-4">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <Checkbox checked={ex.depends_on_guests} onCheckedChange={(v) => updateExtra(i, 'depends_on_guests', !!v)} />
                      <span className="text-sm">Min. cantidad = invitados</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <Checkbox checked={ex.depends_on_hours} onCheckedChange={(v) => updateExtra(i, 'depends_on_hours', !!v)} />
                      <span className="text-sm">Min. cantidad = horas</span>
                    </label>
                  </div>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        <Button type="submit" size="lg" className="w-full" disabled={submitting}>
          {submitting ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Creando...</> : 'Crear Servicio'}
        </Button>
      </form>
    </div>
  );
}
