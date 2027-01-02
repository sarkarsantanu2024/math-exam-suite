/** A login name made from a company, centre or person's name: "Mindmantra Abacus" becomes mindmantraabacus. Empty when nothing usable is left. */
export const suggestUsername = (name: string) => { const s = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '').replace(/^\d+/, '').slice(0, 20); return s.length < 3 ? '' : s; };
const dashed = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
/** The letters in front of every centre username. "MMA Kandi", "MMA Kalyani" and others share MMA; without a shared word it is the initials of the company. */
export function centrePrefix(org: string, centres: string[]) {
  const n = new Map<string, number>(); for (const c of centres) { const w = /^([a-z]{2,6})\b/.exec(dashed(c))?.[1]; if (w && dashed(c) !== w) n.set(w, (n.get(w) ?? 0) + 1); }
  const [w, k] = [...n].sort((a, b) => b[1] - a[1])[0] ?? ['', 0]; if (k >= 2 && k * 3 >= centres.length) return w;
  const words = dashed(org).split('-').filter((x) => /^[a-z]/.test(x)); return (words.length > 1 ? words.map((x) => x[0]).join('') : (words[0] ?? 'org')).slice(0, 6).padEnd(2, 'x');
}
/** mma + "MMA Kandi" = mma-kandi, mma + "Fun & Frolic" = mma-fun-frolic. */
export const centreUsername = (prefix: string, name: string) => { const p = dashed(prefix), s = dashed(name); return (s === p || !s ? p : `${p}-${s.startsWith(`${p}-`) ? s.slice(p.length + 1) : s}`).slice(0, 40).replace(/-$/, ''); };
/** True for a username this app made for a centre before, so it may be replaced. A username a person chose stays. */
export const madeForCentre = (username: string, org: string, code: string, name: string) => { const c = code.toLowerCase().replace(/[^a-z0-9]/g, ''), s = dashed(name); return new RegExp(`^${centrePrefix(org, [])}${c}(-\\d+)?$`).test(username) || centreUsername(username.split('-')[0]!, s) === username || centreUsername(username.split('-')[0]!, s) === username.replace(/-[a-z0-9]+$/, ''); };
/** mma-dum-dum is written MMA-Dum-Dum on screen and on cards. Signing in works with any mix of capitals. */
export const showUsername = (username: string | null, role: string) => (username && ((role.startsWith('centre') && /^[a-z0-9]{2,8}-/.test(username)) || (role === 'examiner' && /^[a-z0-9]{2,8}-examiner-\d+$/.test(username))) ? username.split('-').map((w, i) => (i ? w.charAt(0).toUpperCase() + w.slice(1) : w.toUpperCase())).join('-') : username);
