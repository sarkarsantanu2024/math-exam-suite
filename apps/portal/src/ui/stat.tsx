import type { LucideIcon } from 'lucide-react'; import type { ReactNode } from 'react';
export const Tile = ({ icon: I, tone }: { icon: LucideIcon; tone?: 'a' | 'r' }) => <span className={`tile ${tone ?? ''}`}><I size={tone ? 19 : 23} /></span>;
export const Stats = ({ items }: { items: { icon: LucideIcon; label: string; value: ReactNode }[] }) => <dl className="stats">{items.map((s) => <div key={s.label} className="x-panel stat"><Tile icon={s.icon} /><div><dt>{s.label}</dt><dd>{s.value}</dd></div></div>)}</dl>;
