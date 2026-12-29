'use client';
import { Award, BarChart3, Bell, Building2, FileText, Home, KeyRound, ListChecks, LogOut, Menu, Moon, PencilLine, ScanLine, Settings, Sun, UserCog, Users, type LucideIcon } from 'lucide-react';
import { can, ROLES, type Action, type Role } from '@suite/core/permissions';
import { Sheet } from '@nexvora/ui';
import Link from 'next/link'; import { usePathname, useRouter } from 'next/navigation'; import { useEffect, useState } from 'react';
import { leaveOrg, openChampionship, openOrg, signOut } from '@/lib/actions'; import { useAct } from '@/lib/use'; import { Logo } from './logo';

type Item = { href: string; label: string; icon: LucideIcon; need?: Action };
const ICONS: Record<string, LucideIcon> = { scan: ScanLine };
const NAV: Item[] = [{ href: '/', label: 'Home', icon: Home }, { href: '/students', label: 'Students', icon: Users, need: 'students.view' }, { href: '/marks', label: 'Marks', icon: PencilLine, need: 'marks.enter' }, { href: '/results', label: 'Results', icon: ListChecks, need: 'results.view' }, { href: '/grades', label: 'Grade tables', icon: Award, need: 'reports.view' }, { href: '/reports', label: 'Reports', icon: BarChart3, need: 'reports.view' }, { href: '/centres', label: 'Centres', icon: Building2, need: 'setup.manage' }, { href: '/people', label: 'Logins', icon: UserCog, need: 'staff.manage' }, { href: '/setup', label: 'Setup', icon: Settings, need: 'setup.manage' }];
export type ShellProps = { slug: string; logo: string | null; place: string | null; role: Role; org: string; user: string; superAdmin: boolean; orgs: { id: string; name: string }[]; orgId: string; champs: { id: string; name: string }[]; champ: string | null; unread: number; modules: { href: string; label: string; icon: string }[]; children: React.ReactNode };

export function Shell(p: ShellProps) {
  const path = usePathname(), router = useRouter(), [more, setMore] = useState(false), [, act] = useAct();
  useEffect(() => { if (!p.superAdmin) document.cookie = `brand=${p.slug}; path=/; max-age=31536000; samesite=lax`; }, [p.slug, p.superAdmin]); // the sign-in page on this device keeps the company's look
  const items: Item[] = NAV.filter((i) => !i.need || can(p.role, i.need)); items.splice(Math.min(3, items.length), 0, ...p.modules.map((m) => ({ ...m, icon: ICONS[m.icon] ?? FileText })));
  const on = (h: string) => (h === '/' ? path === '/' : path === h || path.startsWith(h + '/')) ? { 'aria-current': 'page' as const } : {}, tabs = items.slice(0, items.length > 5 ? 4 : 5), rest = items.slice(tabs.length);
  const theme = () => { const dark = getComputedStyle(document.documentElement).colorScheme === 'dark', t = dark ? 'light' : 'dark'; document.documentElement.dataset.theme = t; localStorage.theme = t; };
  const out = async () => { await act(signOut); router.push('/login'); router.refresh(); };
  return <>{p.superAdmin && <div className="super"><span className="x-grow">Super admin inside {p.org}. Everything you do is recorded.</span><button className="x-link" style={{ color: 'inherit' }} onClick={async () => { await act(leaveOrg); router.push('/platform'); }}>All companies</button></div>}
    <div className="shell">
      <aside className="rail"><div className="brand"><Logo size={p.logo ? 40 : 34} src={p.logo} /><span>{p.place ?? p.org}<small>{p.place ? `${p.org}, ${ROLES[p.role].toLowerCase()}` : ROLES[p.role]}</small></span></div><nav aria-label="Main">{items.map((i) => <Link key={i.href} href={i.href} {...on(i.href)}><i.icon size={19} />{i.label}</Link>)}</nav><hr /><nav style={{ flex: 'none' }}><Link href="/account" {...on('/account')}><KeyRound size={19} />My account</Link><a href="#" onClick={(e) => { e.preventDefault(); void out(); }}><LogOut size={19} />Sign out</a></nav></aside>
      <div style={{ minWidth: 0 }}>
        <header className="top">{p.champs.length ? <select className="x-in pick" aria-label="Championship" value={p.champ ?? ''} onChange={(e) => act(() => openChampionship(e.target.value))}>{p.champs.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select> : <b>{p.org}</b>}<span className="x-grow" />
          {p.orgs.length > 1 && <select className="x-in x-d" style={{ width: 'auto' }} aria-label="Company" value={p.orgId} onChange={(e) => act(() => openOrg(e.target.value))}>{p.orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select>}
          <button className="x-icon x-d" aria-label="Light or dark" onClick={theme}><Sun size={20} /></button><Link href="/notifications" className="x-icon" aria-label={`Notifications, ${p.unread} new`}><Bell size={21} />{p.unread > 0 && <span className="badge">{p.unread > 99 ? '99+' : p.unread}</span>}</Link></header>
        <main className="main">{p.children}</main></div>
      <nav className="bottom" aria-label="Main">{tabs.map((i) => <Link key={i.href} href={i.href} {...on(i.href)}><span className="pill x-tap"><i.icon size={23} /></span>{i.label}</Link>)}<button onClick={() => setMore(true)} {...(rest.some((r) => 'aria-current' in on(r.href)) || path === '/account' ? { 'aria-current': 'page' as const } : {})}><span className="pill x-tap"><Menu size={23} /></span>More</button></nav></div>
    {more && <Sheet title={p.place ?? p.org} onClose={() => setMore(false)}><div className="x-stack tight">{[...rest, { href: '/account', label: 'My account', icon: KeyRound }].map((i) => <button key={i.href} className="x-btn t" style={{ justifyContent: 'flex-start', color: 'inherit', fontSize: 16, gap: 18, padding: '0 6px', minHeight: 54 }} onClick={() => { setMore(false); setTimeout(() => router.push(i.href), 60); }}><i.icon size={22} />{i.label}</button>)}
      <button className="x-btn t" style={{ justifyContent: 'flex-start', color: 'inherit', fontSize: 16, gap: 18, padding: '0 6px', minHeight: 54 }} onClick={theme}><Moon size={22} />Light or dark</button><button className="x-btn t" style={{ justifyContent: 'flex-start', color: 'inherit', fontSize: 16, gap: 18, padding: '0 6px', minHeight: 54 }} onClick={out}><LogOut size={22} />Sign out</button>
      {p.orgs.length > 1 && <select className="x-in" aria-label="Company" value={p.orgId} onChange={(e) => act(() => openOrg(e.target.value))}>{p.orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select>}</div></Sheet>}</>;
}
