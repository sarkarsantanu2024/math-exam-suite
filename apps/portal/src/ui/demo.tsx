'use client';
import { FlaskConical } from 'lucide-react'; import { setDemo } from '@/lib/actions'; import { useAct } from '@/lib/use';
/** Shows or hides everything made up. Nothing is deleted. */
export function DemoSwitch({ on }: { on: boolean }) { const [busy, act] = useAct(); return <button className="x-btn demo-sw" role="switch" aria-checked={on} aria-label="Demo data" disabled={busy} onClick={() => act(() => setDemo(!on), on ? 'Demo data hidden' : 'Demo data shown')}><FlaskConical size={18} />Demo data {on ? 'shown' : 'hidden'}<i className="x-switch" /></button>; }
