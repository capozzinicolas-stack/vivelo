/**
 * Embudo de prospeccion para el panel admin. Funciones puras.
 *
 * Cada etapa cuenta los leads que llegaron AL MENOS a ese punto, asi el
 * embudo nunca crece hacia abajo aunque un lead despues se pierda.
 */

/** Meta de la reactivacion: 100 proveedores activos en 90 dias desde el 30-nov-2026 */
export const FUNNEL_GOAL = {
  activeProviders: 100,
  startDate: '2026-11-30',
  days: 90,
  dailyContacts: 16,
  responseRate: 0.15,
  registerRate: 0.05,
} as const;

export interface FunnelLead {
  id: string;
  business_name: string;
  status: string;
  category: string | null;
  municipality: string | null;
  outreach_approved_at: string | null;
  touch_count: number;
  last_contacted_at: string | null;
  last_inbound_at: string | null;
  claim_opened_at?: string | null;
  claimed_at?: string | null;
  profile_id: string | null;
  opt_out_at: string | null;
  vivi_paused_at?: string | null;
  vivi_pause_reason?: string | null;
}

export type StageKey = 'found' | 'qualified' | 'approved' | 'contacted' | 'replied' | 'opened' | 'claimed' | 'active';

export const STAGES: { key: StageKey; label: string }[] = [
  { key: 'found', label: 'Encontrados' },
  { key: 'qualified', label: 'Calificados' },
  { key: 'approved', label: 'Aprobados' },
  { key: 'contacted', label: 'Contactados' },
  { key: 'replied', label: 'Respondieron' },
  { key: 'opened', label: 'Abrieron su link' },
  { key: 'claimed', label: 'Reclamaron perfil' },
  { key: 'active', label: 'Activos (servicio publicado)' },
];

/** Leads de prueba internos: no cuentan en el embudo */
export function isTestLead(l: Pick<FunnelLead, 'business_name'>): boolean {
  return /^prueba\b/i.test(l.business_name.trim());
}

function contacted(l: FunnelLead): boolean {
  return l.touch_count > 0 || !!l.last_contacted_at;
}

/**
 * Etapas a las que llego el lead. Contactado se basa en hechos (mensaje
 * enviado o respuesta); abrir o reclamar el link solo cuenta si hubo contacto,
 * asi las pruebas internas del link no inflan el embudo.
 */
export function stagesReached(l: FunnelLead, activeProfiles: Set<string>): Record<StageKey, boolean> {
  const isContacted = contacted(l) || !!l.last_inbound_at;
  const replied = !!l.last_inbound_at;
  const claimed = isContacted && (!!l.claimed_at || !!l.profile_id);
  const opened = isContacted && (!!l.claim_opened_at || claimed);
  const active = claimed && !!l.profile_id && activeProfiles.has(l.profile_id);
  const approved = !!l.outreach_approved_at || isContacted;
  const qualified = !['new', 'discarded'].includes(l.status) || approved;
  return { found: true, qualified, approved, contacted: isContacted, replied, opened, claimed, active };
}

export interface FunnelStage {
  key: StageKey;
  label: string;
  count: number;
  /** % contra la etapa anterior (null en la primera o si la anterior es 0) */
  stepRate: number | null;
}

export interface FunnelBreakdownRow {
  key: string;
  contacted: number;
  replied: number;
  claimed: number;
  active: number;
  responseRate: number | null;
}

export interface FunnelSummary {
  stages: FunnelStage[];
  byCategory: FunnelBreakdownRow[];
  byMunicipality: FunnelBreakdownRow[];
}

const rate = (num: number, den: number) => (den > 0 ? num / den : null);

function breakdown(leads: FunnelLead[], activeProfiles: Set<string>, keyOf: (l: FunnelLead) => string): FunnelBreakdownRow[] {
  const map = new Map<string, FunnelBreakdownRow>();
  for (const l of leads) {
    const s = stagesReached(l, activeProfiles);
    if (!s.contacted) continue;
    const k = keyOf(l);
    const row = map.get(k) ?? { key: k, contacted: 0, replied: 0, claimed: 0, active: 0, responseRate: null };
    row.contacted++;
    if (s.replied) row.replied++;
    if (s.claimed) row.claimed++;
    if (s.active) row.active++;
    map.set(k, row);
  }
  return [...map.values()]
    .map(r => ({ ...r, responseRate: rate(r.replied, r.contacted) }))
    .sort((a, b) => b.contacted - a.contacted);
}

export function buildFunnel(allLeads: FunnelLead[], activeProfiles: Set<string>): FunnelSummary {
  const leads = allLeads.filter(l => !isTestLead(l));
  const counts: Record<StageKey, number> = { found: 0, qualified: 0, approved: 0, contacted: 0, replied: 0, opened: 0, claimed: 0, active: 0 };
  for (const l of leads) {
    const s = stagesReached(l, activeProfiles);
    for (const st of STAGES) if (s[st.key]) counts[st.key]++;
  }
  const stages = STAGES.map((st, i) => ({
    key: st.key,
    label: st.label,
    count: counts[st.key],
    stepRate: i === 0 ? null : rate(counts[st.key], counts[STAGES[i - 1].key]),
  }));
  return {
    stages,
    byCategory: breakdown(leads, activeProfiles, l => l.category || 'SIN_CATEGORIA'),
    byMunicipality: breakdown(leads, activeProfiles, l => l.municipality || 'Sin municipio'),
  };
}

export interface GoalProgress {
  activeProviders: number;
  target: number;
  daysElapsed: number;
  daysLeft: number;
  /** Cuantos activos deberia haber hoy para ir a ritmo */
  expectedByToday: number;
  onTrack: boolean;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function goalProgress(activeProviders: number, now: Date): GoalProgress {
  const start = new Date(`${FUNNEL_GOAL.startDate}T06:00:00Z`); // medianoche CDMX
  const daysElapsed = Math.min(FUNNEL_GOAL.days, Math.max(0, Math.floor((now.getTime() - start.getTime()) / DAY_MS)));
  const expectedByToday = Math.round((FUNNEL_GOAL.activeProviders * daysElapsed) / FUNNEL_GOAL.days);
  return {
    activeProviders,
    target: FUNNEL_GOAL.activeProviders,
    daysElapsed,
    daysLeft: FUNNEL_GOAL.days - daysElapsed,
    expectedByToday,
    onTrack: activeProviders >= expectedByToday,
  };
}

export interface AttentionItem {
  leadId: string;
  business: string;
  kind: 'vivi_handoff' | 'replied_not_claimed';
  detail: string;
  at: string | null;
}

/** Leads que necesitan que alguien del equipo actue */
export function attentionItems(allLeads: FunnelLead[]): AttentionItem[] {
  const items: AttentionItem[] = [];
  for (const l of allLeads) {
    if (l.opt_out_at) continue;
    if (l.vivi_paused_at) {
      items.push({ leadId: l.id, business: l.business_name, kind: 'vivi_handoff', detail: l.vivi_pause_reason || 'Vivi pausada', at: l.vivi_paused_at });
    } else if (l.last_inbound_at && !l.claimed_at && !l.profile_id && ['replied', 'meeting'].includes(l.status)) {
      items.push({ leadId: l.id, business: l.business_name, kind: 'replied_not_claimed', detail: 'Respondio pero no ha reclamado su perfil', at: l.last_inbound_at });
    }
  }
  return items.sort((a, b) => (b.at || '').localeCompare(a.at || ''));
}
