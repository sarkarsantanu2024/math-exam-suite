'use client';
import { useRouter } from 'next/navigation';
/** A grouped choice that opens a page. */
export function Pick({ label, at, groups }: { label: string; at: string; groups: { name: string; items: { href: string; label: string; id: string }[] }[] }) { const router = useRouter(), all = groups.flatMap((g) => g.items);
  return <select className="x-in pickpage no-print" aria-label={label} value={at} onChange={(e) => router.push(all.find((i) => i.id === e.target.value)!.href)}>{groups.map((g) => <optgroup key={g.name} label={g.name}>{g.items.map((i) => <option key={i.id} value={i.id}>{i.label}</option>)}</optgroup>)}</select>; }
