import { NextResponse } from 'next/server';
import { requireRole, isAuthError } from '@/lib/auth/api-auth';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { CreateContentPostSchema, validateBody } from '@/lib/validations/api-schemas';
import { createPost } from '@/lib/content/pipeline';
import { falConfigured } from '@/lib/content/fal';
import { elevenLabsConfigured } from '@/lib/content/elevenlabs';

export const maxDuration = 60;

/** GET /api/admin/content — ultimos posts generados + estado de configuracion */
export async function GET() {
  const auth = await requireRole(['admin']);
  if (isAuthError(auth)) return auth;
  const { data, error } = await createAdminSupabaseClient()
    .from('content_posts')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(30);
  if (error) return NextResponse.json({ error: 'Error al listar posts' }, { status: 500 });
  return NextResponse.json({
    data,
    config: {
      fal: falConfigured(),
      elevenlabs: elevenLabsConfigured(),
      anthropic: !!process.env.ANTHROPIC_API_KEY,
    },
  });
}

/** POST /api/admin/content — redacta el post y arranca la imagen */
export async function POST(request: Request) {
  const auth = await requireRole(['admin']);
  if (isAuthError(auth)) return auth;
  const { data: body, error: validationError } = await validateBody(request, CreateContentPostSchema);
  if (validationError || !body) return NextResponse.json({ error: validationError }, { status: 400 });

  try {
    const post = await createPost(createAdminSupabaseClient(), body, auth.user.id);
    return NextResponse.json({ data: post });
  } catch (err) {
    console.error('[Content] Error creando post:', err);
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
