# Reactivación Vivelo — Diagnóstico y Plan (2026-11-30)

> Proyecto sin commits desde 2026-04-23 (~7 meses).

## 0. Estado y decisiones (actualizado 2026-11-30)

**Decisiones de Nick:**
- **Situación de partida:** 0 proveedores activos y 0 reservas reales.
- **Meta:** 100 proveedores activos en 90 días, en CDMX y Estado de México.
- **Presupuesto:** ~$2,500 MXN al mes.
- **Venues:** congelado.
- **WhatsApp:** número dedicado a prospección en camino.
- **Embudo manual de abril:** de cada 30 contactados, 8 responden, 4 van a la junta y 2 se registran (~7 % contacto → registro).

**Infraestructura descubierta:**
- Todo vive en el proyecto Vercel `vivelo`, con un solo deploy:
  - `nuevosproveedores.solovivelo.com` **ya está unificado**: el middleware reescribe a `/nuevos-proveedores`.
  - `admin.solovivelo.com` es el mismo deploy.
  - `app.solovivelo.com` **no existe** (no tiene DNS). El panel de proveedor está en `solovivelo.com/dashboard/proveedor`.
- En las env vars de producción de Vercel **faltan** `ANTHROPIC_API_KEY` (Vivi corre en modo demo) y `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` (la dirección del carrito cae al modo manual).
- El repo de GitHub `capozzinicolas-stack/vivelo` es **público**. Se escaneó el historial y no hay secretos commiteados.

**Rama `fix/fragilidades-reactivacion`: hecho**
- [x] **F1:** monto del PaymentIntent recalculado en servidor con precios actuales de servicio, extras y campaña (`src/lib/payment-amount.ts`). Tiene 8 tests.
- [x] **F2:** en producción ya no se cae a mock (Supabase, Stripe y webhook).
- [x] **F3:** migración `00124` con los valores faltantes de `wa_event_type`. Los inserts de `whatsapp_events` ahora loguean error. **Aplicada en prod el 2026-11-30**; faltaba `provider_no_service_reminder`, los otros dos se habían agregado a mano.
- [x] **F4:** limpieza de órdenes abandonadas de más de 12 h dentro del cron `expire-pending-bookings` (`src/lib/orphan-orders.ts`). También cancela los PI abiertos en Stripe.
- [x] **F7:** rate limit y tope de caracteres en `/api/chat`. El modelo ahora sale de `ANTHROPIC_MODEL` (default `claude-sonnet-5-5`).
- [x] **F10:** se quitó el cron de Google Calendar de `vercel.json`.
- [x] **F11:** helper `isAuthorizedCron`, que rechaza la petición si falta `CRON_SECRET`.
- [x] **F12:** rate limit en `coupons/validate`. `terms/accept` valida que el userId exista y que el email coincida.
- [x] Vitest + script `npm test`.

**Pendiente:**
- [x] **F0:** PAT de GitHub revocado (Nick, 2026-11-30).
- [x] **F5:** liquidación del PI centralizada en `src/lib/order-settlement.ts` (accept, reject y cron usan la misma función, con idempotency keys). Si Stripe falla, la orden queda `authorized` y el cron la reintenta. El webhook `payment_intent.canceled` ahora también cancela bookings `confirmed`/`in_progress` que nunca se cobraron y avisa al proveedor. 6 tests.
- [ ] **F6:** cron horario. Hobby solo permite crons diarios y además es de uso no comercial: hay que pasar a Pro. Al subir, cambiar `expire-pending-bookings` a `0 * * * *`.
- [x] **F8:** baseline de migraciones (2026-11-30). Se aplicó en prod la **00031** (`marketing_events`, `utm_attribution`), que faltaba y rompía el tracker de impresiones. Se creó `supabase_migrations.schema_migrations` con las 69 versiones; `supabase migration list` muestra local = remoto. De aquí en adelante: `supabase db push --linked` aplica solo lo nuevo.
- [x] **F9:** llaves. Anthropic ✅ (2026-12-01). Maps ✅: la llave va en el bundle de prod (build de Git) aunque `vercel env ls` no la lista; probablemente es variable compartida del equipo. No borrarla.
- [ ] **F18: Stripe live a nombre de la empresa.** Hoy prod usa las llaves del sandbox "vivelo sandbox" (`acct_1T4Q8tIEnywMe8oS`) de otra persona: nadie puede pagar de verdad. **Bloqueado:** primero hay que revisar la activación de la cuenta (cuál cuenta se usa y si Stripe ya la verificó). Paso a paso:
  1. **Activar la cuenta.** En dashboard.stripe.com, decidir si se usa la cuenta de Ale o una nueva con la razón social. En *Settings → Business → Activate account* llenar: RFC de la empresa, representante legal con INE, domicilio fiscal y CLABE de la empresa para depósitos. En *Settings → Team* invitar a Nick como **Administrator**. Stripe tarda de 1 a 3 días en verificar.
  2. **Llaves live.** Apagar *Test mode* e ir a *Developers → API keys*. Copiar `pk_live_…` y `sk_live_…` y cargarlas desde `~/vivelo` (el valor se pega en la terminal, nunca en el chat):
     - `vercel env rm STRIPE_SECRET_KEY production` y luego `vercel env add STRIPE_SECRET_KEY production`
     - `vercel env rm NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY production` y luego `vercel env add NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY production`
  3. **Webhook live.** En live: *Developers → Webhooks → Add endpoint*. La URL es `https://solovivelo.com/api/stripe/webhook`, con los eventos `payment_intent.amount_capturable_updated`, `payment_intent.succeeded`, `payment_intent.canceled`, `payment_intent.payment_failed` y `charge.refunded`. Copiar el *Signing secret* (`whsec_…`) y cargarlo con `vercel env rm STRIPE_WEBHOOK_SECRET production` y luego `vercel env add STRIPE_WEBHOOK_SECRET production`.
  4. **Redeploy.** En Vercel: *Deployments*, abrir el último de main y darle *Redeploy* (las variables `NEXT_PUBLIC_` se hornean en el build).
  5. **Validar.** Comprar un servicio barato con tarjeta real, aceptarlo como proveedor (se captura el cobro) y cancelarlo para probar el reembolso. En Stripe revisar que el webhook respondió 200 en los cuatro eventos, y en la DB que la orden pasó por `authorized`, `paid` y `refunded`.
- [x] **F13:** el webhook reclama el evento en `stripe_webhook_events` antes de procesarlo (PK → sin doble proceso). Si falla, libera el claim y responde 500 para que Stripe reintente.
- [x] **F14:** CI en GitHub Actions (`.github/workflows/ci.yml`): lint, tipos y tests en cada PR.
- [x] **F17:** 0 warnings de lint. La validación de 24 h usa hora CDMX (`src/lib/timezone.ts`); además antes nunca se ejecutaba porque `start_time` viene como `HH:MM:SS` y la fecha salía inválida.
- [x] **F15:** Next 16.4.6 + React 19 (2026-12-01). `cookies()`/`params` async (codemod), `createServerSupabaseClient` ahora es async. ESLint 9 flat config (`eslint.config.mjs`); reglas nuevas de react-hooks v7 quedan como warning (75) para limpiar después. xlsx 0.20.3 desde el CDN oficial de SheetJS, vitest 5. `npm audit`: de 4 críticas/19 altas a 0 críticas/1 alta (`glob` vía `googleapis`, solo Google Calendar, inactivo).
  - [x] `src/middleware.ts` → `src/proxy.ts` (convencion de Next 16), 2026-12-01.
  - [x] 75 warnings de lint resueltos (2026-12-01); las reglas de react-hooks v7 vuelven a su nivel por defecto (error).

## 0.1 Categorías prioritarias (research 2026-11-30)

**Arranque en temporada de posadas:** se priorizan las categorías de contratación rápida.

| Categoría | Meta (de 100) | Por qué |
|-----------|---------------|---------|
| Taquiza / catering | 30 | Es el rubro más grande del evento, se decide en días y hay mucha oferta en Maps |
| Mesa de dulces / globos / decoración | 20 | Infantiles, XV y bautizos; ticket bajo |
| Renta de mobiliario | 20 | Va en casi cualquier evento en casa o jardín; muchísima oferta en Maps |
| Meseros / bartenders (Staff) | 15 | Pico en diciembre; muchos operan solo por FB o WhatsApp |
| DJ / audio | 15 | Se contrata en el 72 % de las bodas y se decide en 1–3 semanas |

- **Fase 2:** fotógrafo y maquillaje (decisión de mucha consideración), mariachi e inflables.
- **Fuentes:** Forbes MX (porcentajes de contratación en bodas), Cronoshare (precios por municipio), Profeco/ADN40, ANPEC/N+.
- **Falta validar:** la demanda relativa en Google Trends con geo MX-CMX y MX-MEX.
- **Municipios y alcaldías:** Iztapalapa, GAM, Coyoacán, Tlalpan, Benito Juárez, Naucalpan, Ecatepec, Tlalnepantla, Neza, Huixquilucan, Atizapán.

**Implicación del embudo** (7 % de contacto a registro, suponiendo que ~70 % de los registrados publica):
- Para 100 activos hacen falta ~1,450 contactos calificados en 90 días, es decir **~16 al día**.
- A ese volumen, automatizar el sourcing y el primer contacto es imprescindible.

## 1. Qué tenemos

**Producto (según CLAUDE.md + código):** marketplace completo y funcional en papel:
- Catálogo con 7 categorías, 9 zonas, landing pages SEO (zona / categoría / evento) y blog CMS.
- Carrito y checkout con Stripe **auth & capture**: el proveedor tiene 48 h para aceptar.
- Cancelaciones con reembolso, campañas de admin, cupones de proveedor y referidos V1.
- Datos fiscales, import masivo por Excel, admin portal con auditoría.
- WhatsApp event-driven vía Mirlo (28 touchpoints) y Vivi (chat IA).

**Salud técnica:**
- `tsc` da 0 errores. `lint` da 0 errores y 4 warnings.
- **Cero tests y sin CI.**
- Next 14.2.35 (fuera de soporte), con 23 vulnerabilidades en dependencias: 1 crítica y 14 altas.

**Material de prospección que ya existe (manual):**
- `secuencia-dm-outbound-proveedores.md`: DMs de Instagram con criterios de prospecto.
- `marketing/whatsapp-templates-proveedores.md`, `plantilla-whatsapp-sesion-proveedores.md`.
- `marketing/vivi-prompt-contexto-outreach-frio.md` (outreach en frío de abril 2026, botones "saber más / registrarme / junta").
- `guion-video-prospeccion-proveedores.md`, prompts de HeyGen.
- Landing `nuevosproveedores.solovivelo.com`, que **no está en este repo**.
- Cron `provider-no-service-reminder`, que hoy **está roto** (ver F3).

**Lo que no existe:** ninguna tabla de leads ni de pipeline, ningún tracking de origen del proveedor y ninguna automatización de búsqueda o contacto.

---

## 2. Pendientes de fragilidades (arreglar ANTES de reabrir)

### 🔴 Crítico

**F0. Token de GitHub expuesto en el remote.**
- Problema: `git remote -v` muestra un PAT dentro de la URL.
- Fix: revocarlo en GitHub, cambiar a `git remote set-url origin https://github.com/capozzinicolas-stack/vivelo.git` y usar `gh auth`.
- Esfuerzo: S

**F1. El cliente decide cuánto se cobra.**
- Problema: `api/stripe/create-payment-intent/route.ts:16,106` usa el `amount` del body sin compararlo con `orders.total` ni con Σ `bookings.total`. Un usuario puede autorizar $1 por una orden de $10,000.
- Fix: calcular el monto en el servidor y validar `pi.amount` en el webhook.
- Esfuerzo: S

**F2. Mock silencioso en producción.**
- Problema:
  - `isMockMode` cae a `true` si falta la env var.
  - Sin `STRIPE_SECRET_KEY` se devuelve un PI falso y el checkout "confirma" sin cobrar.
  - Sin `STRIPE_WEBHOOK_SECRET` el webhook responde 200.
- Fix: en `NODE_ENV=production`, lanzar error en vez de caer a mock.
- Esfuerzo: S

**F3. Enum de WhatsApp incompleto.**
- Problema: `client_payment_authorized`, `provider_booking_accepted` y `provider_no_service_reminder` no están en ninguna migración. El cron de recordatorio falla a diario y los inserts en `whatsapp_events` fallan sin aviso.
- Fix: nueva migración con `ALTER TYPE ... ADD VALUE` y revisar `error` en los inserts.
- Esfuerzo: S

### 🟠 Alto

**F4. Bookings `pending` huérfanos.**
- Problema: un checkout abandonado deja el booking sin deadline, y bloquea la agenda del proveedor para siempre.
- Fix: cron que cancele órdenes y bookings `pending` sin PI autorizado después de 2 h.
- Esfuerzo: S

**F5. Captura fallida sin reintento.**
- Problema: el booking queda `confirmed` aunque `capture()` falle. Si la autorización vence (~7 días), `payment_intent.canceled` no cancela los bookings confirmados. Resultado: el proveedor trabaja y no cobra.
- Fix: flag `capture_failed`, cron de reintento, alerta al admin y corregir el handler `canceled`.
- Esfuerzo: M

**F6. Expiración de 48 h con cron diario.**
- Problema: el desfase puede llegar a 24 h más de lo prometido.
- Fix: plan Vercel Pro con cron horario, o expiración "lazy" al leer.
- Esfuerzo: S

**F7. `/api/chat` (Vivi) abierto.**
- Problema: no tiene auth ni rate limit, así que cualquiera puede generar gasto de Anthropic.
- Fix: rate limit por IP y tope de tokens.
- Esfuerzo: S

**F8. Migraciones sin trazabilidad.**
- Problema: hay huecos de numeración, `00116` sin trackear y reemplazada por `00117`, y scripts "ensure" sueltos. No se sabe qué está aplicado en prod.
- Fix: `supabase db diff` contra prod, crear una baseline y adoptar el Supabase CLI.
- Esfuerzo: M

**F9. Llaves y modelos posiblemente vencidos.**
- Problema: Anthropic tiene hardcodeado `claude-sonnet-4-20250514`. Mirlo, Resend, Google Maps y el webhook de Stripe pueden estar vencidos. A `.env.example` le faltan variables.
- Fix: rotar y validar cada llave, actualizar el modelo y completar `.env.example`.
- Esfuerzo: S

### 🟡 Medio

**F10. Google Calendar sigue en `vercel.json`.**
- Problema: el cron `/api/google-calendar/cron-sync` sigue programado aunque está "no integrar", y queda abierto si falta `CRON_SECRET`.
- Fix: quitarlo de `vercel.json`.
- Esfuerzo: S

**F11. Validación débil de `CRON_SECRET`.**
- Problema: si la variable no está definida, el header `Bearer undefined` pasa la validación.
- Fix: rechazar la petición si la variable está vacía.
- Esfuerzo: S

**F12. Endpoints públicos frágiles.**
- Problema:
  - `terms/accept` acepta cualquier `userId`, así que se pueden falsificar aceptaciones legales.
  - `coupons/validate` y `referrals/apply` no tienen rate limit.
  - `google-calendar/on-booking-update` no tiene auth.
- Fix: agregar auth o rate limit según el caso.
- Esfuerzo: S

**F13. Idempotencia del webhook.**
- Problema: el evento se registra al final, así que los side effects (WhatsApp, referidos) pueden duplicarse.
- Fix: hacer el insert del evento al inicio.
- Esfuerzo: S

**F14. Cero tests en rutas de dinero.**
- Fix: vitest para `commission`, `cancellation` y captura parcial, más CI con lint, tsc y test.
- Esfuerzo: M

**F15. Upgrade de Next 14 → 15/16 y `xlsx` → `exceljs`.**
- Por qué: cierra las vulnerabilidades críticas y altas.
- Esfuerzo: L

### ⚪ Bajo

**F16. Higiene del repo.**
- Problema: hay más de 60 archivos de marketing sin trackear en la raíz, incluidos videos de unos 670 MB.
- Fix: moverlos a Drive o a un repo `vivelo-marketing` y endurecer `.gitignore`.
- Esfuerzo: S

**F17. Detalles menores.** 4 warnings de lint y la validación de 24 h hecha en UTC.

**Orden sugerido:** F0 → F1 → F2 → F3 → F4 → F5 → F7 → F10/F11 → F9 → F8 → F14 → F15.
Los ítems S del bloque crítico/alto se resuelven en ~2–3 días de trabajo.

---

## 3. To-dos de mejoras (después de estabilizar)

**Crecimiento y oferta**
- [ ] Tracking de origen del proveedor: `profiles.acquisition_source`, `lead_id` y `utm_*`. Hoy no sabemos de dónde viene cada uno.
- [ ] Generador IA de servicio: el proveedor pega su IG, web o ficha de Google y Claude arma el borrador del servicio (título, descripción, precio sugerido, fotos) en `pending_review`. Es el mayor quitafricción del alta.
- [ ] Onboarding wizard (ya planeado en TASKS.md) con checklist y % de perfil completo en admin.
- [ ] Unificar `nuevosproveedores.solovivelo.com` con `/register?role=provider` y el tracking.

**Demanda y conversión**
- [ ] Analytics de búsquedas sin resultados por categoría × zona. Esto alimenta la prospección: buscar oferta donde hay demanda.
- [ ] Favoritos y calendario visual de disponibilidad (ya en el roadmap).
- [ ] Solicitud de cotización / lead cuando no hay disponibilidad, en vez de un callejón sin salida.
- [ ] Reseñas reales: pedirlas por WhatsApp después del evento (el touchpoint ya existe y el flujo de reseñas no tiene uso).

**Operación**
- [ ] Monitoreo con Sentry y alertas de crons y webhooks fallidos (Slack o email).
- [ ] Dashboard de salud: bookings atascados, capturas fallidas, emails y WhatsApp fallidos.
- [ ] Liquidación a proveedores semi-automática. Hoy es manual, incluidos los beneficios de referidos.
- [ ] Venues: la propuesta ya está cerrada en `PROPUESTA-VENUES.md`; retomarla cuando haya tracción.

---

## 4. Sistema de Prospección Automática de Proveedores

**Objetivo:** que el sistema encuentre, califique, contacte y active proveedores sin intervención manual. Nick solo atiende juntas y excepciones.

```
[1 Sourcing] → [2 Enriquecer + Score] → [3 Outreach multicanal] → [4 Vivi califica]
      ↑                                                                  ↓
[8 Métricas / gaps de oferta] ← [7 Activación] ← [6 Alta asistida IA] ← [5 Registro con lead_id]
```

### 4.1 Sourcing (cron diario, por categoría × zona)
- **Google Places API** (la llave de Maps ya existe): text search tipo "fotógrafo de bodas Querétaro", "renta de mobiliario Puebla", etc. Devuelve nombre, teléfono, web, rating, # reseñas y dirección. Es la fuente principal, legal y estructurada.
- **Instagram:** perfiles de negocio vía Bright Data (el plugin ya está disponible). Sirve para enriquecer: seguidores, actividad y fotos.
- **Priorización:** empezar por combinaciones categoría × zona con poca oferta y mucha búsqueda. Para eso hace falta el analytics de búsqueda.

### 4.2 Datos: nueva tabla `provider_leads` (aislada, no toca profiles ni bookings)
- **Identidad:** `id`, `business_name`, `category`, `subcategory`, `zone`, `phone_e164`, `email`, `website`, `instagram`.
- **Calidad:** `google_place_id`, `rating`, `reviews_count`, `followers`.
- **Pipeline:**
  - `score`, `source`, `status`.
  - Valores de `status`: `new` → `qualified` → `contacted` → `replied` → `meeting` → `registered` → `service_published` → `first_sale`; o bien `lost` / `opted_out`.
  - `next_action_at`, `touch_count`, `last_channel`, `opt_out_at`, `notes`.
- **Dedup:** por `phone_e164`, `place_id`, `instagram` y contra `profiles.phone`.

### 4.3 Enriquecimiento + scoring (Claude Haiku/Sonnet, batch)
- Clasificar categoría y subcategoría reales, zona y si es negocio (no persona) y está activo.
- Señales del score:
  - rating ≥ 4.3
  - reseñas ≥ 10
  - web o IG activo
  - categoría con demanda
  - no es cadena grande
- Solo los leads con score ≥ umbral pasan a outreach.

### 4.4 Outreach automático (cadencias con tope diario)
| Día | Canal | Contenido |
|-----|-------|-----------|
| 0 | WhatsApp (template aprobado vía Mirlo) | Copy de abril personalizado ({servicio}, {zona}) + 3 botones |
| 3 | Email (Resend, dominio secundario) | Beneficios + caso de uso + link con `?lead=` |
| 7 | WhatsApp follow-up | Urgencia real: cupo Early Adopter / sesión grupal |
| 14 | Cierre | "¿Lo dejamos para después?" → `lost` |

**Reglas de cadencia:**
- Se detiene al responder, registrarse o escribir "BAJA".
- Horario: lunes a viernes 10–19 h.
- Rampa de volumen: 20 → 50 → 150 diarios, vigilando el *quality rating* del número.

**Riesgos y cumplimiento:**
- WhatsApp a contactos sin opt-in puede tumbar el número. Recomendación: **número dedicado para prospección**, separado del número operativo.
- Respetar la LFPDPPP: aviso de privacidad y opt-out en cada mensaje.
- Los DMs de Instagram **no se automatizan** (ToS de Meta). Quedan como cola semi-manual sugerida por el sistema.

### 4.5 Vivi califica (Mirlo, prompt de outreach frío ya existente)
- Resuelve objeciones (comisión, "¿hay clientes?").
- Recoge categoría, zona y rango de precios.
- Manda el link de registro con `lead_id`, o agenda junta (Calendly) si el lead es de alto valor.
- Webhook Mirlo → Vivelo para actualizar `status` del lead (`replied`, `meeting`).

### 4.6 Alta asistida por IA (lo que hace que "se sumen solos")
- `/register?lead=<id>` pre-llena nombre, teléfono, categoría y zona.
- Primer servicio pre-generado desde su Google, IG o web: descripción, fotos y extras sugeridos. El proveedor solo revisa precio y publica.
- Al registrarse: `lead.status = registered` y se enlaza `profiles.acquisition_source`.

### 4.7 Activación
- Touchpoints existentes (arreglando F3): `provider_no_service_reminder`, `provider_service_approved`.
- Nuevos:
  - "Te faltan datos bancarios"
  - "Tu servicio tuvo X vistas"
  - "Primera reserva"
- Sesión grupal semanal automatizada: invitación más el recordatorio que ya existe en la plantilla.

### 4.8 Panel admin `/admin-portal/dashboard/prospeccion`
- Embudo por etapa, conversión por canal, categoría y zona, y costo por proveedor activado.
- Cola de excepciones: leads `meeting`, respuestas que Vivi no supo manejar y DMs de IG sugeridos.
- Controles: pausar campaña, ajustar tope diario y umbral de score, editar copies.

### 4.9 Fases
| Fase | Entregable | Esfuerzo |
|------|-----------|----------|
| P0 | Arreglar F0–F5, F7, F9, F10 | 2–4 días |
| P1 | `provider_leads` + sourcing Google Places + scoring + import a CSV/admin | 3–4 días |
| P2 | Cadencias WA/email + webhook Mirlo + `lead_id` en registro | 4–5 días |
| P3 | Generador IA de servicio + embudo en admin | 4–6 días |
| P4 | Instagram/Bright Data, analytics de demanda para priorizar, A/B de copies | continuo |

**Estado P1 (rama `feat/prospeccion-p1`, 2026-12-02):** código listo, falta activarlo.
- [x] Migración `00129_provider_leads.sql`: `provider_leads` + `lead_sourcing_runs`, solo admin por RLS. **No aplicada en prod.**
- [x] `src/lib/prospecting/`: 9 búsquedas × 30 municipios de CDMX/EdoMex, intercaladas según la meta por categoría. Incluye cliente de Places API (New), normalización de teléfono e Instagram, dedup (place_id, teléfono, IG y `profiles.phone`) y score 0–100 con umbral 50. 13 tests.
- [x] Cron `/api/cron/source-leads` diario a las 16:00 UTC. Tope `PROSPECTING_DAILY_REQUESTS` (30 llamadas al día ≈ 900 al mes) y pausa con `PROSPECTING_ENABLED=false`.
- [x] Panel `/dashboard/prospeccion` (admin): embudo, uso de cuota, búsqueda manual, filtros, cambio de status y export CSV/XLSX.
- [ ] **Nick:** crear en Google Cloud una llave server-side restringida a *Places API (New)* y cargarla con `vercel env add GOOGLE_PLACES_API_KEY production`. Costo: SKU *Text Search Enterprise*, con ~1,000 llamadas gratis al mes (verificar en la consola) y alerta de presupuesto.
- [ ] Aplicar la 00129 en prod y hacer el primer lote manual desde el panel para calibrar el score.

**Métricas meta (para calibrar después del primer lote):** respuesta ≥ 15 %, registro ≥ 5 % de contactados, servicio publicado ≥ 60 % de registrados.

## Incidente 2026-12-01: RLS desactivado en `profiles`
- Supabase Security Advisor detecto RLS apagado en `public.profiles`: `anon` podia leer, editar, borrar y truncar todos los perfiles (incl. `role`, RFC/CLABE).
- Migracion `00125_profiles_rls_reenable.sql` aplicada en prod el 2026-12-01: `is_admin()` sin recursion, trigger de columnas privilegiadas, revoke INSERT/DELETE/TRUNCATE, RLS reactivado, `profiles_public` con `security_invoker`, `category_field_definitions` escritura solo admin. Verificado: anon lee `[]` y no puede editar.
- [x] RFC/CLABE: migracion `00126` (privilegios por columna + RPC `get_my_banking`) aplicada 2026-12-01 tras desplegar el codigo sin `select('*')`. La CLABE tambien salia en el HTML publico de servicios (`provider:profiles(*)`); ya no. Verificado: anon recibe 42501 al pedir `clabe` o `*`.
- [x] Email/telefono: migracion `00127` aplicada 2026-12-01 (PR #2). SELECT directo revocado; RPC `get_profile_contacts` solo los da al propio usuario, admin, contraparte de reserva y referidos. Verificado con roles simulados: select directo bloqueado, proveedor ve a su cliente y no a otros, admin ve 25/25.
- [x] Advisor: migracion `00128` (2026-12-01): `search_path` fijo en 13 funciones, se elimino el INSERT abierto de `referral_rewards` y se acoto el de `marketing_events`. `stripe_webhook_events` sin politicas es intencional. Los avisos de configuracion de Auth (si aparecen en el dashboard) se cambian ahi.
- [x] Monitoreo: `src/lib/alerts.ts` manda email (ALERT_EMAIL o admins) si falla el webhook de Stripe o una captura; cron diario `/api/cron/health-check` (14:30 UTC) revisa ordenes atascadas, reservas sin expirar, emails y WhatsApp fallidos.

## Prueba E2E de checkout en prod (2026-12-01)
- Flujo auth & capture verificado de punta a punta con tarjeta 4242 (Stripe test): orden `pending` → `authorized` (webhook, deadline 48h) → proveedor acepta → captura → `payment_intent.succeeded` → orden `paid`, booking `confirmed`, comision 720 (12%).
- Hallazgos corregidos durante la prueba:
  - Webhook de Stripe ("vivelo sandbox", `we_1T4QFAIEnywMe8oSyPNyWYMZ`) no escuchaba `payment_intent.amount_capturable_updated` ni `payment_intent.canceled`: ninguna orden con auth & capture se habia autorizado nunca. Agregados.
  - WhatsApps fire-and-forget se perdian al congelarse la funcion serverless (solo existian `provider_welcome`). Fix con `waitUntil` (commit af4e1cf) — pendiente de deploy.
  - Direccion bloqueada cuando Google Places falla (BillingNotEnabledMapError). Fix en `address-autocomplete.tsx` (e16735c) — pendiente de deploy. Cuenta de facturacion de Google Cloud reabierta.
- [ ] Las llaves de Stripe en prod son del sandbox "vivelo sandbox" (`acct_1T4Q8tIEnywMe8oS`) de otra persona. Para cobrar de verdad: cuenta verificada a nombre de la empresa, llaves live y webhook live con los 5 eventos.
- [x] Maps: la llave si esta en el build de prod (ver F9).
