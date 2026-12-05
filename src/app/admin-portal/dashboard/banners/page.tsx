import { redirect } from 'next/navigation';

/** Los banners de landing ahora viven como pestaña de Marketing */
export default function BannersRedirect() {
  redirect('/dashboard/marketing?tab=landing');
}
