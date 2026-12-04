'use client';

import { useState, useMemo } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { usePathname, useRouter } from 'next/navigation';
import { cn } from '@/lib/utils';
import { useAuthContext } from '@/providers/auth-provider';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { ADMIN_LEVEL_CONFIG, ADMIN_LEVEL_LABELS } from '@/lib/constants';
import type { AdminLevel } from '@/types/database';
import {
  LayoutDashboard,
  CalendarCheck,
  Users,
  ShieldCheck,
  Menu,
  LogOut,
  DollarSign,
  Settings,
  Megaphone,
  FileText,
  Bell,
  Store,
  Star,
  CircleUser,
  Receipt,
  Image as ImageIcon,
  Gift,
  MessagesSquare, Radar, Clapperboard, Inbox, FileCheck2, CalendarClock } from 'lucide-react';

const adminNavItems = [
  { label: 'Resumen', href: '/dashboard', icon: LayoutDashboard },
  { label: 'Usuarios', href: '/dashboard/usuarios', icon: Users },
  { label: 'Proveedores', href: '/dashboard/proveedores', icon: Store },
  { label: 'Servicios', href: '/dashboard/servicios', icon: ShieldCheck },
  { label: 'Reservas', href: '/dashboard/reservas', icon: CalendarCheck },
  { label: 'Reviews', href: '/dashboard/reviews', icon: Star },
  { label: 'Fiscal', href: '/dashboard/fiscal', icon: Receipt },
  { label: 'Finanzas', href: '/dashboard/finanzas', icon: DollarSign },
  { label: 'Marketing', href: '/dashboard/marketing', icon: Megaphone },
  { label: 'Referidos', href: '/dashboard/referidos', icon: Gift },
  { label: 'Inbox WhatsApp', href: '/dashboard/inbox', icon: Inbox },
  { label: 'Plantillas WhatsApp', href: '/dashboard/plantillas', icon: FileCheck2 },
  { label: 'Agenda de Vivi', href: '/dashboard/agenda', icon: CalendarClock },
  { label: 'Prospeccion', href: '/dashboard/prospeccion', icon: Radar },
  { label: 'Generador de posts', href: '/dashboard/generador', icon: Clapperboard },
  { label: 'Banners', href: '/dashboard/banners', icon: ImageIcon },
  { label: 'Contenido', href: '/dashboard/contenido', icon: FileText },
  { label: 'Notificaciones', href: '/dashboard/notificaciones', icon: Bell },
  { label: 'Conversaciones', href: '/dashboard/whatsapp', icon: MessagesSquare },
  { label: 'Configuracion', href: '/dashboard/configuracion', icon: Settings },
  { label: 'Mi Perfil', href: '/dashboard/perfil', icon: CircleUser },
];

function getVisibleNavItems(adminLevel: AdminLevel | null | undefined) {
  const level = adminLevel || 'super_admin';
  const config = ADMIN_LEVEL_CONFIG[level];
  if (!config || config.allowedSections.includes('*')) return adminNavItems;
  return adminNavItems.filter((item) => config.allowedSections.includes(item.href));
}

function NavLinks({
  items,
  pathname,
  onNav,
}: {
  items: typeof adminNavItems;
  pathname: string;
  onNav?: () => void;
}) {
  // C5 FIX: Middleware rewrites /dashboard/* → /admin-portal/dashboard/* internally,
  // so usePathname() returns the rewritten path. Normalize for active state comparison.
  const normalizedPathname = pathname.replace(/^\/admin-portal/, '');

  return (
    <nav className="flex flex-col gap-1">
      {items.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          onClick={onNav}
          className={cn(
            'flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
            normalizedPathname === item.href
              ? 'bg-primary text-primary-foreground'
              : 'text-muted-foreground hover:bg-muted hover:text-foreground'
          )}
        >
          <item.icon className="h-4 w-4" />
          {item.label}
        </Link>
      ))}
    </nav>
  );
}

function AdminLevelBadge({ level }: { level: AdminLevel | null | undefined }) {
  if (!level) return null;
  return (
    <Badge variant="secondary" className="text-[10px] px-1.5 py-0 font-normal">
      {ADMIN_LEVEL_LABELS[level]}
    </Badge>
  );
}

export function AdminSidebar() {
  const pathname = usePathname();
  const router = useRouter();
  const { signOut, user } = useAuthContext();
  const [open, setOpen] = useState(false);

  const visibleItems = useMemo(
    () => getVisibleNavItems(user?.admin_level),
    [user?.admin_level]
  );

  const handleSignOut = async () => {
    await signOut();
    router.push('/login');
  };

  return (
    <>
      {/* Mobile menu button */}
      <div className="fixed right-4 top-4 z-40 lg:hidden">
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetTrigger asChild>
            <Button variant="outline" size="icon" aria-label="Abrir menu">
              <Menu className="h-5 w-5" />
            </Button>
          </SheetTrigger>
          <SheetContent side="right" className="w-64 p-0">
            <SheetHeader className="border-b p-4">
              <SheetTitle className="text-left">Admin</SheetTitle>
            </SheetHeader>
            <div className="flex flex-col justify-between h-[calc(100%-65px)]">
              <div className="p-4">
                {user && (
                  <div className="mb-4 rounded-lg bg-muted p-3">
                    <p className="text-sm font-medium">{user.full_name}</p>
                    <p className="text-xs text-muted-foreground">{user.email}</p>
                    <AdminLevelBadge level={user.admin_level} />
                  </div>
                )}
                <NavLinks items={visibleItems} pathname={pathname} onNav={() => setOpen(false)} />
              </div>
              <div className="border-t p-4">
                <Button
                  variant="ghost"
                  className="w-full justify-start gap-3 text-muted-foreground"
                  onClick={handleSignOut}
                >
                  <LogOut className="h-4 w-4" />
                  Cerrar Sesion
                </Button>
              </div>
            </div>
          </SheetContent>
        </Sheet>
      </div>

      {/* Desktop sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:border-r lg:bg-card lg:sticky lg:top-0 lg:h-screen lg:overflow-y-auto">
        <div className="flex h-full flex-col">
          <div className="border-b p-4">
            <Link href="/dashboard">
              <Image src="/logo-vivelo.png" alt="Vivelo" width={110} height={33} className="h-8 w-auto" />
            </Link>
          </div>
          <div className="flex flex-1 flex-col justify-between p-4">
            <div>
              {user && (
                <div className="mb-6 rounded-lg bg-muted p-3">
                  <p className="text-sm font-medium">{user.full_name}</p>
                  <p className="text-xs text-muted-foreground">{user.email}</p>
                  <AdminLevelBadge level={user.admin_level} />
                </div>
              )}
              <NavLinks items={visibleItems} pathname={pathname} />
            </div>
            <div className="border-t pt-4">
              <Button
                variant="ghost"
                className="w-full justify-start gap-3 text-muted-foreground"
                onClick={handleSignOut}
              >
                <LogOut className="h-4 w-4" />
                Cerrar Sesion
              </Button>
            </div>
          </div>
        </div>
      </aside>
    </>
  );
}
