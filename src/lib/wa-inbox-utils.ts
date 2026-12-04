/** Funciones puras del inbox de WhatsApp (se usan tambien en el navegador) */

export interface PreviewInput { kind?: string; body?: string | null; templateName?: string | null }

/** Ventana de 24 h de Meta: texto libre solo si el contacto escribio hace menos */
export const WA_WINDOW_HOURS = 24;

export function windowOpen(lastInboundAt: string | null | undefined, now = new Date()): boolean {
  if (!lastInboundAt) return false;
  return now.getTime() - new Date(lastInboundAt).getTime() < WA_WINDOW_HOURS * 60 * 60 * 1000;
}

/** Texto corto para la lista de conversaciones */
export function messagePreview(m: PreviewInput): string {
  if (m.kind === 'template' && m.templateName) return `📄 ${m.templateName}`;
  return (m.body || '').replace(/\s+/g, ' ').trim().slice(0, 140) || '(sin texto)';
}

/** Rellena {{nombre}} del texto de una plantilla con sus parametros */
export function renderTemplateText(text: string, params: Record<string, string> | null | undefined): string {
  return text.replace(/\{\{\s*(\w+)\s*\}\}/g, (all, key: string) => params?.[key] ?? all);
}

/** Nombres de parametros ({{nombre}}) en el orden en que aparecen */
export function templateParamNames(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/\{\{\s*(\w+)\s*\}\}/g)) if (!out.includes(m[1])) out.push(m[1]);
  return out;
}

