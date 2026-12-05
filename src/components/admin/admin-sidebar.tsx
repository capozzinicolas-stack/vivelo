'use client';

import { useState, useMemo, useSyncExternalStore } from 'react';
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
  Receipt,
  Gift,
  ChevronDown,
  MessagesSquare, Radar, Clapperboard, Inbox, FileCheck2, CalendarClock,
  type LucideIcon,
} from 'lucide-react';

interface NavItem { label: string; href: string; icon: LucideIcon }
interface NavGroup { title: string | null; items: NavItem[] }

/** Menu agrupado por area. Un grupo sin titulo (o de un solo elemento) se muestra como link suelto. */
export const adminNavGroups: NavGroup[] = [
  { title: null, items: [{ label: 'Resumen', href: '/dashboard', icon: LayoutDashboard }] },
  {
    title: 'Captacion de proveedores',
    items: [
      { label: 'Prospeccion', href: '/dashboard/prospeccion', icon: Radar },
      { label: 'Inbox WhatsApp', href: '/dashboard/inbox', icon: Inbox },
      { label: 'Agenda de Vivi', href: '/dashboard/agenda', icon: CalendarClock },
      { label: 'Plantillas WhatsApp', href: '/dashboard/plantillas', icon: FileCheck2 },
    ],
  },
  {
    title: 'Operacion',
    items: [
      { label: 'Reservas', href: '/dashboard/reservas', icon: CalendarCheck },
      { label: 'Servicios', href: '/dashboard/servicios', icon: ShieldCheck },
      { label: 'Reviews', href: '/dashboard/reviews', icon: Star },
    ],
  },
  {
    title: 'Proveedores',
    items: [
      { label: 'Proveedores', href: '/dashboard/proveedores', icon: Store },
      { label: 'Datos fiscales', href: '/dashboard/fiscal', icon: Receipt },
      { label: 'Referidos', href: '/dashboard/referidos', icon: Gift },
    ],
  },
  { title: null, items: [{ label: 'Finanzas', href: '/dashboard/finanzas', icon: DollarSign }] },
  {
    title: 'Marketing y contenido',
    items: [
      { label: 'Marketing', href: '/dashboard/marketing', icon: Megaphone },
      { label: 'Blog', href: '/dashboard/contenido', icon: FileText },
      { label: 'Generador de posts', href: '/dashboard/generador', icon: Clapperboard },
    ],
  },
  {
    title: 'Sistema',
    items: [
      { label: 'Usuarios', href: '/dashboard/usuarios', icon: Users },
      { label: 'Configuracion', href: '/dashboard/configuracion', icon: Settings },
      { label: 'Notificaciones', href: '/dashboard/notificaciones', icon: Bell },
      { label: 'Avisos WhatsApp', href: '/dashboard/whatsapp', icon: MessagesSquare },
    ],
  },
];

function getVisibleNavGroups(adminLevel: AdminLevel | null | undefined): NavGroup[] {
  const level = adminLevel || 'super_admin';
  const config = ADMIN_LEVEL_CONFIG[level];
  if (!config || config.allowedSections.includes('*')) return adminNavGroups;
  return adminNavGroups
    .map(g => ({ ...g, items: g.items.filter(i => config.allowedSections.includes(i.href)) }))
    .filter(g => g.items.length > 0);
}

/** Activo si es la pagina o una subpagina (/dashboard solo exacto) */
export function isNavActive(pathname: string, href: string): boolean {
  // C5 FIX: el proxy reescribe /dashboard/* → /admin-portal/dashboard/*; usePathname() da la ruta reescrita
  const p = pathname.replace(/^\/admin-portal/, '');
  if (href === '/dashboard') return p === '/dashboard';
  return p === href || p.startsWith(`${href}/`);
}

function NavLink({ item, pathname, onNav }: { item: NavItem; pathname: string; onNav?: () => void }) {
  const active = isNavActive(pathname, item.href);
  return (
    <Link
      href={item.href}
      onClick={onNav}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
        active ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground'
      )}
    >
      <item.icon className="h-4 w-4" />
      {item.label}
    </Link>
  );
}

const OPEN_KEY = 'vivelo-admin-menu-open';
const OPEN_EVENT = 'vivelo-admin-menu-open-change';

/** Secciones abiertas a mano, guardadas en este navegador */
function readOpen(): string {
  try { return localStorage.getItem(OPEN_KEY) || '{}'; } catch { return '{}'; }
}
function subscribeOpen(cb: () => void) {
  window.addEventListener('storage', cb);
  window.addEventListener(OPEN_EVENT, cb);
  return () => { window.removeEventListener('storage', cb); window.removeEventListener(OPEN_EVENT, cb); };
}

function NavLinks({ groups, pathname, onNav }: { groups: NavGroup[]; pathname: string; onNav?: () => void }) {
  const activeGroup = groups.find(g => g.items.some(i => isNavActive(pathname, i.href)))?.title ?? null;
  const raw = useSyncExternalStore(subscribeOpen, readOpen, () => '{}');
  const open = useMemo<Record<string, boolean>>(() => {
    try { const v = JSON.parse(raw); return v && typeof v === 'object' ? v : {}; } catch { return {}; }
  }, [raw]);

  // El grupo de la pagina actual arranca abierto; lo que se abra o cierre a mano se recuerda
  const isGroupOpen = (title: string) => open[title] ?? title === activeGroup;
  const toggle = (title: string) => {
    const next = { ...open, [title]: !isGroupOpen(title) };
    try { localStorage.setItem(OPEN_KEY, JSON.stringify(next)); } catch { /* sin storage */ }
    window.dispatchEvent(new Event(OPEN_EVENT));
  };

  return (
    <nav className="flex flex-col gap-1">
      {groups.map((g, gi) => {
        if (!g.title || g.items.length === 1) {
          return g.items.map(item => <NavLink key={item.href} item={item} pathname={pathname} onNav={onNav} />);
        }
        const isOpen = isGroupOpen(g.title);
        return (
          <div key={g.title} className={cn(gi > 0 && 'mt-1')}>
            <button
              type="button"
              onClick={() => toggle(g.title!)}
              aria-expanded={isOpen}
              className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              {g.title}
              <ChevronDown className={cn('h-4 w-4 transition-transform', isOpen && 'rotate-180')} />
            </button>
            {isOpen && (
              <div className="mt-1 flex flex-col gap-1 border-l pl-2 ml-3">
                {g.items.map(item => <NavLink key={item.href} item={item} pathname={pathname} onNav={onNav} />)}
              </div>
            )}
          </div>
        );
      })}
    </nav>
  );
}

/** Tarjeta del usuario: lleva a Mi Perfil (ya no es un link del menu) */
function UserCard({ name, email, level, onNav, className }: {
  name: string | null; email: string | null; level: AdminLevel | null | undefined; onNav?: () => void; className?: string;
}) {
  return (
    <Link href="/dashboard/perfil" onClick={onNav} title="Mi perfil" className={cn('block rounded-lg bg-muted p-3 transition-colors hover:bg-muted/70', className)}>
      <p className="text-sm font-medium">{name}</p>
      <p className="text-xs text-muted-foreground">{email}</p>
      <div className="mt-1 flex items-center gap-2">
        <AdminLevelBadge level={level} />
        <span className="text-[11px] text-muted-foreground underline-offset-2 hover:underline">Mi perfil</span>
      </div>
    </Link>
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

  const visibleGroups = useMemo(
    () => getVisibleNavGroups(user?.admin_level),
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
              <div className="overflow-y-auto p-4">
                {user && (
                  <UserCard name={user.full_name} email={user.email} level={user.admin_level} onNav={() => setOpen(false)} className="mb-4" />
                )}
                <NavLinks groups={visibleGroups} pathname={pathname} onNav={() => setOpen(false)} />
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
                <UserCard name={user.full_name} email={user.email} level={user.admin_level} className="mb-6" />
              )}
              <NavLinks groups={visibleGroups} pathname={pathname} />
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
