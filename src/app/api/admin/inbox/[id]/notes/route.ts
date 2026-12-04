import { NextResponse } from 'next/server';
import { requireRole, isAuthError } from '@/lib/auth/api-auth';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { InboxNoteSchema, validateBody } from '@/lib/validations/api-schemas';

type RouteContext = { params: Promise<{ id: string }> };

/** POST /api/admin/inbox/[id]/notes — nota interna (el contacto no la ve) */
export async function POST(request: Request, { params }: RouteContext) {
  const auth = await requireRole(['admin']);
  if (isAuthError(auth)) return auth;
  const { id } = await params;
  const { data: body, error: validationError } = await validateBody(request, InboxNoteSchema);
  if (validationError || !body) return NextResponse.json({ error: validationError }, { status: 400 });

  const { data, error } = await createAdminSupabaseClient().from('wa_conversation_notes')
    .insert({ conversation_id: id, author_id: auth.user.id, body: body.body })
    .select('id, body, author_id, created_at').single();
  if (error) return NextResponse.json({ error: 'No se pudo guardar la nota' }, { status: 500 });
  return NextResponse.json({ data });
}

/** DELETE /api/admin/inbox/[id]/notes?noteId= — solo el autor */
export async function DELETE(request: Request, { params }: RouteContext) {
  const auth = await requireRole(['admin']);
  if (isAuthError(auth)) return auth;
  const { id } = await params;
  const noteId = new URL(request.url).searchParams.get('noteId');
  if (!noteId) return NextResponse.json({ error: 'Falta noteId' }, { status: 400 });

  const { data, error } = await createAdminSupabaseClient().from('wa_conversation_notes')
    .delete().eq('id', noteId).eq('conversation_id', id).eq('author_id', auth.user.id).select('id');
  if (error) return NextResponse.json({ error: 'No se pudo borrar' }, { status: 500 });
  if (!data?.length) return NextResponse.json({ error: 'Solo puedes borrar tus notas' }, { status: 403 });
  return NextResponse.json({ ok: true });
}
