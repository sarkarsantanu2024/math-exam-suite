import 'server-only'; import { publicBrand } from '@suite/core'; import { cookies } from 'next/headers';
/** Whose look a signed-out page wears: the one in the link, else the company last opened on this device. */
export const brandFor = async (slug?: string | string[]) => publicBrand((typeof slug === 'string' && slug) || (await cookies()).get('brand')?.value);
