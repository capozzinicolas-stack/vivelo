import { NextResponse } from 'next/server';
import { requireRole, isAuthError } from '@/lib/auth/api-auth';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { advancePost } from '@/lib/content/pipeline';

export const maxDuration = 60;

/** GET /api/admin/content/[id] — avanza la generacion un paso (polling) y regresa el post */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole(['admin']);
  if (isAuthError(auth)) return auth;
  const { id } = await params;
  const post = await advancePost(createAdminSupabaseClient(), id);
  if (!post) return NextResponse.json({ error: 'Post no encontrado' }, { status: 404 });
  return NextResponse.json({ data: post });
}
