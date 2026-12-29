import type { Brand } from '@suite/core'; import { Logo } from './logo'; import { logoUrl, Theme } from './theme';
export function Gate({ children, brand = null }: { children: React.ReactNode; brand?: Brand | null }) {
  return <div className="gate"><Theme color={brand?.primary_color} /><aside><div className="x-row nowrap"><Logo size={brand?.logo ? 52 : 34} src={logoUrl(brand)} /><b>{brand?.name ?? 'Exam Portal'}</b></div><h1>Abacus and Vedic maths exams, from registration to rank.</h1></aside><section>{children}</section></div>;
}
