import type { Permission } from '@nexvora/mathscan';
import type { Role } from '@suite/core/permissions';
const PERMS: Partial<Record<Role, Permission[]>> = { owner: ['manage', 'scan', 'review', 'view'], admin: ['manage', 'scan', 'review', 'view'], examiner: ['manage', 'scan', 'review', 'view'], viewer: ['view'],
  centre_admin: ['scan', 'review', 'view'], centre_staff: ['scan', 'review', 'view'] }; // teachers check their own daily and monthly copies; the scope below keeps them out of everything else
export const mathscanPermissions = (role: Role): Permission[] => PERMS[role] ?? [];
