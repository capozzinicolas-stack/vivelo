import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { getLeadByClaimToken } from '@/lib/prospecting/claims';
import { ClaimProfileClient } from './claim-client';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Reclama tu perfil | Vivelo',
  description: 'Revisa el perfil que armamos para tu negocio y publícalo en Vivelo.',
  robots: { index: false, follow: false },
};

interface PageProps {
  params: Promise<{ token: string }>;
}

export default async function ReclamaPage({ params }: PageProps) {
  const { token } = await params;
  const lead = await getLeadByClaimToken(createAdminSupabaseClient(), token, { markOpened: true });
  if (!lead) notFound();

  const inactive = lead.status === 'opted_out' || lead.status === 'discarded';

  return (
    <ClaimProfileClient
      token={token}
      businessName={lead.business_name}
      municipality={lead.municipality}
      rating={lead.rating}
      reviewsCount={lead.reviews_count}
      phoneNational={lead.phone_e164?.replace(/^\+52/, '') ?? ''}
      draft={lead.draft}
      alreadyClaimed={!!lead.claimed_at}
      inactive={inactive}
    />
  );
}
