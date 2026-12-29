import type { Brand } from '@suite/core'; import { Award, ScanLine, Users } from 'lucide-react'; import { Logo } from './logo'; import { logoUrl, Theme } from './theme';
const DOES = [[Users, 'Register students from every centre'], [ScanLine, 'Scan answer sheets and enter marks'], [Award, 'Ranks, certificates and results online']] as const;
export function Gate({ children, brand = null }: { children: React.ReactNode; brand?: Brand | null }) {
  const name = brand?.name ?? 'Exam Portal';
  return <div className="gate"><Theme color={brand?.primary_color} /><aside><div className="x-row nowrap"><Logo size={brand?.logo ? 52 : 38} src={logoUrl(brand)} /><b className="name">{name}</b></div>
    <div className="pitch"><h1>Abacus and Vedic maths exams, from registration to rank.</h1><p>One place for centres, examiners and organisers, so exam day is about the students and not the paperwork.</p><ul>{DOES.map(([I, t]) => <li key={t}><span><I size={18} /></span>{t}</li>)}</ul></div><small>© {name}</small></aside><section><div>{children}</div></section></div>;
}
