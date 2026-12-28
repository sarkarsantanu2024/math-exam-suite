import { mathscanPermissions } from '@suite/mathscan-portal/permissions';
import type { PortalModule } from './types';
export default { name: 'mathscan', label: 'Scan', href: '/mathscan', icon: 'scan', visible: (role) => mathscanPermissions(role).length > 0 } satisfies PortalModule;
