import type { Permission } from '@nexvora/mathscan';
import type { Role } from '@suite/core/permissions';
const PERMS: Partial<Record<Role, Permission[]>> = { owner: ['manage', 'scan', 'review', 'view'], admin: ['manage', 'scan', 'review', 'view'], examiner: ['manage', 'scan', 'review', 'view'], viewer: ['view'] };
export const mathscanPermissions = (role: Role): Permission[] => PERMS[role] ?? [];
