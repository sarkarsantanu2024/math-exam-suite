import type { Role } from '@suite/core';
export type PortalModule = { name: string; label: string; href: string; icon: string; visible: (role: Role) => boolean };
