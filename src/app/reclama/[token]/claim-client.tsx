'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { Star, Check, Plus, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import { useAuth } from '@/hooks/use-auth';
import { priceUnitLabel, type ClaimDraft } from '@/lib/prospecting/claim-draft';

interface Props {
  token: string;
  businessName: string;
  municipality: string | null;
  rating: number | null;
  reviewsCount: number | null;
  phoneNational: string;
  draft: ClaimDraft;
  alreadyClaimed: boolean;
  inactive: boolean;
}

type Step = 'review' | 'account' | 'done';

const fmt = (n: number) => `$${Math.round(n).toLocaleString('es-MX')}`;

export function ClaimProfileClient(props: Props) {
  const { token, businessName, municipality, rating, reviewsCount, phoneNational, draft, alreadyClaimed, inactive } = props;
  const { user, signUp } = useAuth();

  const [step, setStep] = useState<Step>('review');
  const [price, setPrice] = useState<number>(draft.suggested_price);
  const [description, setDescription] = useState(draft.description);
  const [extras, setExtras] = useState<Record<string, { on: boolean; price: number }>>(
    () => Object.fromEntries(draft.extras.map(e => [e.key, { on: false, price: 0 }]))
  );

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [phone, setPhone] = useState(phoneNational);
  const [terms, setTerms] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [optOut, setOptOut] = useState<null | 'asking' | 'done'>(null);

  const isProvider = user?.role === 'provider';
  const signedInOtherRole = !!user && !isProvider;

  const example = useMemo(() => {
    if (draft.price_unit === 'por persona') return `50 invitados = ${fmt(price * 50)}`;
    if (draft.price_unit === 'por hora') return `5 horas = ${fmt(price * 5)}`;
    return null;
  }, [price, draft.price_unit]);

  if (alreadyClaimed || inactive) {
    return (
      <Shell>
        <div className="space-y-4 p-6 text-center">
          <h1 className="text-xl font-bold text-deep-purple">
            {alreadyClaimed ? 'Este perfil ya fue reclamado' : 'Este link ya no está activo'}
          </h1>
          <p className="text-sm text-muted-foreground">
            {alreadyClaimed ? 'Si es tuyo, entra a tu cuenta para administrarlo.' : 'Si quieres publicar tu negocio en Vivelo, regístrate como proveedor.'}
          </p>
          <Button asChild className="w-full"><Link href={alreadyClaimed ? '/login' : '/register'}>{alreadyClaimed ? 'Iniciar sesión' : 'Registrarme'}</Link></Button>
        </div>
      </Shell>
    );
  }

  if (optOut === 'done') {
    return (
      <Shell>
        <div className="space-y-3 p-6 text-center">
          <h1 className="text-xl font-bold text-deep-purple">Listo, no te volveremos a escribir</h1>
          <p className="text-sm text-muted-foreground">Gracias por avisarnos.</p>
        </div>
      </Shell>
    );
  }

  const extrasPayload = Object.entries(extras)
    .filter(([, v]) => v.on && v.price > 0)
    .map(([key, v]) => ({ key, price: v.price }));

  async function claim() {
    const res = await fetch(`/api/reclama/${token}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ price, description, extras: extrasPayload }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error || 'No se pudo publicar tu perfil');
  }

  async function handlePublish() {
    setError('');
    if (!price || price <= 0) { setError('Pon el precio que cobras'); return; }
    if (description.trim().length < 20) { setError('La descripción es muy corta'); return; }
    if (isProvider) {
      setSubmitting(true);
      try { await claim(); setStep('done'); } catch (e) { setError(e instanceof Error ? e.message : 'Error'); }
      finally { setSubmitting(false); }
      return;
    }
    setStep('account');
  }

  async function handleAccount(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    const digits = phone.replace(/\D/g, '');
    if (digits.length !== 10) { setError('El teléfono debe tener 10 dígitos'); return; }
    if (password.length < 8) { setError('La contraseña debe tener al menos 8 caracteres'); return; }
    if (!terms) { setError('Debes aceptar los Términos para Proveedores'); return; }

    setSubmitting(true);
    try {
      await signUp(email, password, fullName, 'provider', digits);
      // Igual que el registro normal: guardar aceptacion de terminos (no bloqueante)
      try {
        const { createClient } = await import('@/lib/supabase/client');
        const { data: { user: authUser } } = await createClient().auth.getUser();
        if (authUser) {
          await fetch('/api/terms/accept', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ userId: authUser.id, termsType: 'provider', termsVersion: '1.0', fullName, email }),
          });
        }
      } catch { /* no bloqueante */ }
      await claim();
      setStep('done');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo crear tu cuenta');
    } finally {
      setSubmitting(false);
    }
  }

  async function sendOptOut(reason: 'not_my_business' | 'not_interested') {
    await fetch(`/api/reclama/${token}/optout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason }),
    }).catch(() => {});
    setOptOut('done');
  }

  return (
    <Shell>
      <header className="space-y-3 bg-deep-purple px-5 pb-6 pt-5 text-white">
        <p className="text-sm font-semibold tracking-wide text-gold">vivelo · proveedores</p>
        <h1 className="text-2xl font-bold leading-tight">
          {step === 'done' ? '¡Listo! Tu perfil está en revisión' : `${businessName}, ya armamos tu perfil`}
        </h1>
        {step !== 'done' && (
          <p className="text-sm text-white/90">Revisa el precio y publícalo. Publicar no cuesta nada: solo pagas comisión cuando vendes.</p>
        )}
        <span className="inline-block rounded-full bg-gold px-3 py-1 text-xs font-bold text-deep-purple">
          Early Adopter: 0% de comisión 3 meses desde el lanzamiento
        </span>
      </header>

      {step === 'review' && (
        <div className="space-y-5 px-4 py-5">
          <Steps current={1} />

          <section className="space-y-2 rounded-xl border bg-white p-4">
            <h2 className="text-lg font-bold">{draft.title}</h2>
            {(rating || municipality) && (
              <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
                {rating ? <span className="inline-flex items-center gap-1"><Star className="h-4 w-4 fill-gold text-gold" aria-hidden />{rating}{reviewsCount ? ` · ${reviewsCount} reseñas en Google` : ''}</span> : null}
                {municipality ? <span>· {municipality}</span> : null}
              </p>
            )}
            <Label htmlFor="desc" className="sr-only">Descripción</Label>
            <Textarea id="desc" value={description} onChange={e => setDescription(e.target.value)} rows={4} maxLength={2000} />
            <p className="text-xs text-muted-foreground">Texto sugerido a partir de tu ficha de Google. Edítalo como quieras.</p>
          </section>

          <section className="space-y-3 rounded-xl border bg-white p-4">
            <Label htmlFor="price" className="text-base font-bold">¿Cuánto cobras {priceUnitLabel(draft.price_unit)}?</Label>
            <div className="flex items-center gap-2">
              <span className="text-lg">$</span>
              <Input id="price" type="number" inputMode="numeric" min={1} value={price || ''} onChange={e => setPrice(Number(e.target.value) || 0)} className="h-12 text-lg" />
              <span className="text-sm text-muted-foreground">MXN</span>
            </div>
            <p className="text-xs text-muted-foreground">Pon el precio que cobras hoy; lo puedes cambiar cuando quieras.</p>
            {example && price > 0 && <p className="text-sm">{example}</p>}
          </section>

          {draft.extras.length > 0 && (
            <section className="space-y-3 rounded-xl border bg-white p-4">
              <p className="text-base font-bold">Extras que ofreces <span className="font-normal text-muted-foreground">(opcional)</span></p>
              <div className="space-y-2">
                {draft.extras.map(x => {
                  const st = extras[x.key];
                  return (
                    <div key={x.key} className="space-y-2">
                      <button
                        type="button"
                        aria-pressed={st.on}
                        onClick={() => setExtras(prev => ({ ...prev, [x.key]: { ...prev[x.key], on: !prev[x.key].on } }))}
                        className={`flex min-h-11 w-full items-center gap-2 rounded-full border px-4 text-left text-sm ${st.on ? 'border-deep-purple bg-deep-purple text-white' : 'border-input bg-white text-deep-purple'}`}
                      >
                        {st.on ? <Check className="h-4 w-4" aria-hidden /> : <Plus className="h-4 w-4" aria-hidden />}
                        {x.name}
                      </button>
                      {st.on && (
                        <div className="flex items-center gap-2 pl-4">
                          <Label htmlFor={`ex-${x.key}`} className="text-xs text-muted-foreground">Precio $</Label>
                          <Input id={`ex-${x.key}`} type="number" inputMode="numeric" min={0} value={st.price || ''} className="h-10 w-32"
                            onChange={e => setExtras(prev => ({ ...prev, [x.key]: { ...prev[x.key], price: Number(e.target.value) || 0 } }))} />
                          <span className="text-xs text-muted-foreground">{x.price_type === 'per_person' ? 'por persona' : x.price_type === 'per_hour' ? 'por hora' : 'fijo'}</span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {signedInOtherRole && (
            <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-800">Tienes la sesión abierta con una cuenta que no es de proveedor. Cierra sesión para reclamar este perfil.</p>
          )}
          {error && <p className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}

          <Button className="h-12 w-full text-base" onClick={handlePublish} disabled={submitting || signedInOtherRole}>
            {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />}
            {isProvider ? 'Publicar mi perfil' : 'Continuar'}
          </Button>
          <p className="text-center text-xs text-muted-foreground">Vivelo revisa cada servicio antes de mostrarlo a clientes.</p>

          <OptOut state={optOut} onAsk={() => setOptOut('asking')} onCancel={() => setOptOut(null)} onSend={sendOptOut} />
        </div>
      )}

      {step === 'account' && (
        <form onSubmit={handleAccount} className="space-y-4 px-4 py-5">
          <Steps current={2} />
          <p className="text-sm text-muted-foreground">Último paso: crea tu cuenta para administrar tu perfil y recibir reservas.</p>
          <Field id="name" label="Tu nombre" value={fullName} onChange={setFullName} autoComplete="name" required />
          <Field id="email" label="Correo" type="email" value={email} onChange={setEmail} autoComplete="email" required />
          <Field id="phone" label="WhatsApp (10 dígitos)" type="tel" value={phone} onChange={setPhone} autoComplete="tel-national" required />
          <Field id="password" label="Contraseña (mínimo 8 caracteres)" type="password" value={password} onChange={setPassword} autoComplete="new-password" required />
          <div className="flex items-start gap-3">
            <Checkbox id="terms" checked={terms} onCheckedChange={v => setTerms(v === true)} className="mt-0.5" />
            <Label htmlFor="terms" className="text-sm font-normal leading-snug">
              Acepto los <Link href="/terminos-y-condiciones" target="_blank" className="underline">Términos para Proveedores</Link> y el <Link href="/terminos-programas-proveedores" target="_blank" className="underline">programa Early Adopter</Link>.
            </Label>
          </div>
          {error && <p className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
          <Button type="submit" className="h-12 w-full text-base" disabled={submitting}>
            {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />}
            Publicar mi perfil
          </Button>
          <button type="button" onClick={() => setStep('review')} className="w-full text-center text-sm underline">Volver</button>
          <p className="text-center text-xs text-muted-foreground">¿Ya tienes cuenta? <Link href={`/login?redirect=/reclama/${token}`} className="underline">Inicia sesión</Link></p>
        </form>
      )}

      {step === 'done' && (
        <div className="space-y-4 px-5 py-6">
          <p className="text-sm">Te avisamos por WhatsApp cuando esté publicado. Falta un paso para poder recibir pagos:</p>
          <div className="space-y-2 rounded-xl border-2 border-gold bg-white p-4">
            <p className="font-bold">Datos bancarios (2 minutos)</p>
            <p className="text-sm text-muted-foreground">CLABE y datos fiscales. Sin esto tu perfil se ve, pero no puede recibir reservas.</p>
            <Button asChild className="h-12 w-full"><Link href="/dashboard/proveedor/datos-fiscales">Agregar datos bancarios</Link></Button>
          </div>
          <Button asChild variant="outline" className="w-full"><Link href="/dashboard/proveedor/servicios">Ir a mi panel</Link></Button>
        </div>
      )}
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return <main className="mx-auto min-h-[70vh] w-full max-w-md bg-off-white">{children}</main>;
}

function Steps({ current }: { current: 1 | 2 }) {
  const items = ['Revisa y pon precio', 'Crea tu cuenta'];
  return (
    <ol className="flex gap-2 text-xs">
      {items.map((label, i) => (
        <li key={label} className={`flex-1 rounded-lg px-2 py-2 text-center ${i + 1 === current ? 'bg-deep-purple text-white' : 'bg-deep-purple/10 text-deep-purple'}`}>
          {i + 1}. {label}
        </li>
      ))}
    </ol>
  );
}

function Field(p: { id: string; label: string; value: string; onChange: (v: string) => void; type?: string; autoComplete?: string; required?: boolean }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={p.id}>{p.label}</Label>
      <Input id={p.id} type={p.type || 'text'} value={p.value} onChange={e => p.onChange(e.target.value)} autoComplete={p.autoComplete} required={p.required} className="h-12" />
    </div>
  );
}

function OptOut(p: { state: null | 'asking' | 'done'; onAsk: () => void; onCancel: () => void; onSend: (r: 'not_my_business' | 'not_interested') => void }) {
  if (p.state !== 'asking') {
    return <button type="button" onClick={p.onAsk} className="w-full text-center text-sm text-muted-foreground underline">Este no es mi negocio · No me interesa</button>;
  }
  return (
    <div className="space-y-2 rounded-lg border bg-white p-3 text-sm">
      <p>¿Qué pasó?</p>
      <div className="flex flex-col gap-2">
        <Button variant="outline" onClick={() => p.onSend('not_my_business')}>Este no es mi negocio</Button>
        <Button variant="outline" onClick={() => p.onSend('not_interested')}>No me interesa, no me escriban</Button>
        <button type="button" onClick={p.onCancel} className="text-xs underline">Cancelar</button>
      </div>
    </div>
  );
}
