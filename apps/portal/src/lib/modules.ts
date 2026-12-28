import { INSTALLED } from '@/modules';
import type { Role } from '@suite/core';
/** A module shows up only when it is installed and named in MODULES in .env. */
export const moduleOn = (name: string) => (process.env.MODULES ?? '').split(',').map((s) => s.trim()).includes(name);
export const modulesFor = (role: Role) => INSTALLED.filter((m) => moduleOn(m.name) && m.visible(role)).map(({ href, label, icon }) => ({ href, label, icon }));
