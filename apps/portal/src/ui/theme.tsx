import type { Brand } from '@suite/core'; import { themeCss } from '@suite/core/theme';
/** Recolours everything on the page in the company's colour. themeCss only accepts a #rrggbb value, so nothing else can reach the page. */
export const Theme = ({ color }: { color?: string | null }) => { const css = themeCss(color ?? ''); return css ? <style dangerouslySetInnerHTML={{ __html: css }} /> : null; };
export const logoUrl = (b: Pick<Brand, 'slug' | 'logo'> | null) => (b?.logo ? `/api/logo/${b.slug}?v=${b.logo}` : null);
