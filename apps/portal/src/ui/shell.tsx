'use client';
import { Award, BarChart3, Bell, Building2, ChevronDown, FileText, FlaskConical, Home, KeyRound, LayoutDashboard, ListChecks, LogOut, Menu as MenuIcon, Moon, PencilLine, ScanLine, Settings, UserCog, Users, type LucideIcon } from 'lucide-react';
import { Sheet } from '@nexvora/ui'; import { can, isCentre, ROLES, type Action, type Role } from '@suite/core/permissions';
import Link from 'next/link'; import { usePathname, useRouter } from 'next/navigation'; import { useEffect, useState } from 'react';
import { leaveOrg, openChampionship, openOrg, setDemo, signOut } from '@/lib/actions'; import { useAct } from '@/lib/use'; import { Logo } from './logo'; import { Menu } from './menu';

type Item = { href: string; /** the address it stands for, when that is wider than the link */ at?: string; label: string; icon: LucideIcon; need?: Action };
const ICONS: Record<string, LucideIcon> = { scan: ScanLine };
const NAV: Item[] = [{ href: '/', label: 'Dashboard', icon: LayoutDashboard }, { href: '/centres', label: 'Centres', icon: Building2, need: 'setup.manage' }, { href: '/students', label: 'Students', icon: Users, need: 'students.view' }, { href: '/marks', label: 'Marks', icon: PencilLine, need: 'marks.enter' }, { href: '/results', label: 'Results', icon: ListChecks, need: 'results.view' }, { href: '/grades', label: 'Grade tables', icon: Award, need: 'reports.view' }, { href: '/reports', label: 'Reports', icon: BarChart3, need: 'reports.view' }, { href: '/people', label: 'Centre credentials', icon: UserCog, need: 'users.manage' }, { href: '/setup', label: 'Setup', icon: Settings, need: 'setup.manage' }];
export type ShellProps = { slug: string; logo: string | null; place: string | null; role: Role; org: string; user: string; login: string | null; superAdmin: boolean; /** null: not theirs to switch */ demo: boolean | null; orgs: { id: string; name: string }[]; orgId: string; champs: { id: string; name: string }[]; champ: string | null; unread: number; modules: { href: string; label: string; icon: string }[]; children: React.ReactNode };

export function Shell(p: ShellProps) {
  const path = usePathname(), router = useRouter(), [drawer, setDrawer] = useState(false), [busy, act] = useAct();
  useEffect(() => { if (!p.superAdmin) document.cookie = `brand=${p.slug}; path=/; max-age=31536000; samesite=lax`; }, [p.slug, p.superAdmin]); // the sign-in page on this device keeps the company's look
  useEffect(() => setDrawer(false), [path]);
  const items: Item[] = NAV.filter((i) => !i.need || can(p.role, i.need)); const scans = (can(p.role, 'marks.enter') || isCentre(p.role)) && p.modules.some((m) => m.icon === 'scan');
  items.splice(items.findIndex((i) => i.href === '/students') + 1, 0, ...p.modules.map((m) => ({ ...m, href: scans && m.icon === 'scan' ? `${m.href}/scan` : m.href, at: m.href, icon: ICONS[m.icon] ?? FileText })));
  const on = (h: string) => (h === '/' ? path === '/' : path === h || path.startsWith(h + '/')) ? { 'aria-current': 'page' as const } : {}, at = (i: Item) => on(i.at ?? i.href);
  // Whoever scans gets the camera in the middle of the bar, one tap away; the rest of the pages are behind the menu button.
  const scan = scans ? items.find((i) => i.icon === ScanLine) : undefined, pick = (...h: string[]) => h.map((x) => items.find((i) => i.href === x)).filter((i): i is Item => !!i);
  const tabs = scan ? [...pick('/', isCentre(p.role) ? '/students' : '/marks'), scan, ...(can(p.role, 'setup.manage') ? pick('/centres', '/students') : pick('/results', '/reports'))] : items.slice(0, items.length > 5 ? 4 : 5), rest = scan ? [] : items.slice(tabs.length);
  const theme = () => { const dark = getComputedStyle(document.documentElement).colorScheme === 'dark', t = dark ? 'light' : 'dark'; document.documentElement.dataset.theme = t; localStorage.theme = t; };
  const out = async () => { await act(signOut); router.push('/login'); router.refresh(); };
  /** Desk: icons only and back, remembered on this device. Phone: the menu comes up from the bottom. */
  const toggle = () => { if (matchMedia('(max-width: 760px)').matches) return setDrawer(true); const d = document.documentElement.dataset; if (d.rail) { delete d.rail; localStorage.removeItem('rail'); } else { d.rail = 'small'; localStorage.rail = 'small'; } };
  const me = p.login ?? p.user, words = me.split(/[\s._-]+/).filter(Boolean), initials = (words.length > 1 ? words.slice(0, 2).map((w) => [...w][0]).join('') : me.slice(0, 2)).toUpperCase(); // people know each login by its username
  return <><div className="shell">
      <aside className="rail"><Link href="/" className="brand"><Logo size={36} src={p.logo} /><span>{p.org}</span></Link><nav aria-label="Main">{items.map((i) => <Link key={i.href} href={i.href} title={i.label} {...at(i)}><i.icon size={18} /><span>{i.label}</span></Link>)}</nav></aside>
      <div className="page">
        <header className="top"><button className="x-icon" aria-label="Menu" onClick={toggle}><MenuIcon size={20} /></button><div className="place"><b>{p.place ?? p.org}</b><small>{ROLES[p.role]}</small></div>
          {p.champs.length > 0 && <select className="x-in pick" aria-label="Championship" value={p.champ ?? ''} onChange={(e) => act(() => openChampionship(e.target.value))}>{p.champs.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}<span className="x-grow gap" />
          <Link href="/notifications" className="x-icon" aria-label={`Notifications, ${p.unread} new`}><Bell size={20} />{p.unread > 0 && <span className="badge">{p.unread > 99 ? '99+' : p.unread}</span>}</Link>
          <Menu label="My menu" button={<><span className="face">{initials}</span><span className="x-d"><b>{me}</b><small>{ROLES[p.role]}</small></span><ChevronDown size={16} className="x-d" /></>}><div className="head"><b>{me}</b><small>{ROLES[p.role]}, {p.place ?? p.org}</small></div>
            {p.orgs.length > 1 && <select className="x-in" aria-label="Company" value={p.orgId} onChange={(e) => act(() => openOrg(e.target.value))}>{p.orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select>}
            <Link href="/account"><KeyRound size={17} />My account</Link><Link href="/"><Home size={17} />Dashboard</Link><button onClick={theme}><Moon size={17} />Light or dark</button>{p.demo !== null && <button role="switch" aria-checked={p.demo} disabled={busy} onClick={() => act(() => setDemo(!p.demo), p.demo ? 'Demo data hidden' : 'Demo data shown')}><FlaskConical size={17} />Demo data<i className="x-switch" /></button>}<hr /><button className="x-red" onClick={out}><LogOut size={17} />Sign out</button></Menu></header>
        {p.superAdmin && <div className="super"><span className="x-grow">Super admin inside {p.org}. Everything you do is recorded.</span><button className="x-btn s" onClick={async () => { await act(leaveOrg); router.push('/platform'); }}><LogOut size={15} />All companies</button></div>}
        <main className="main">{p.children}</main></div>
      <nav className="bottom" aria-label="Shortcuts">{tabs.map((i) => <Link key={i.href} href={i === scan ? `${i.href}?camera=1` : i.href} className={i === scan ? 'scan' : undefined} {...at(i)}><span className="pill x-tap"><i.icon size={23} /></span>{i.label}</Link>)}{rest.length > 0 && <button onClick={() => setDrawer(true)} {...(rest.some((r) => 'aria-current' in at(r)) ? { 'aria-current': 'page' as const } : {})}><span className="pill x-tap"><MenuIcon size={23} /></span>More</button>}</nav>
      {/* replace: the page takes the place of the drawer's own step in the history, so Back works as expected */}
      {drawer && <Sheet title="Menu" onClose={() => setDrawer(false)}><nav className="sheetnav" aria-label="All pages">{items.map((i) => <Link key={i.href} href={i.href} replace onClick={(e) => { if (i.href === path) { e.preventDefault(); setDrawer(false); } }} {...at(i)}><i.icon size={20} />{i.label}</Link>)}</nav></Sheet>}</div></>;
}
