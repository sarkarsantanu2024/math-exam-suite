/** The one permission map. Server code and UI both ask can(); the database enforces the same scopes with row policies. */
export const ROLES = {
  owner: 'Organiser', admin: 'Admin', zone_coordinator: 'Zone coordinator', centre_admin: 'Centre', centre_staff: 'Teacher', examiner: 'Examiner', viewer: 'Viewer',
} as const;
export type Role = keyof typeof ROLES;
export type Action =
  | 'org.manage' | 'users.manage' | 'setup.manage' | 'centres.view' | 'students.view' | 'students.edit' | 'students.approve' | 'students.import'
  | 'results.view' | 'marks.enter' | 'marks.import' | 'marks.adjust' | 'ranking.run' | 'grades.manage' | 'position.override' | 'results.publish'
  | 'reports.view' | 'documents.print' | 'audit.view' | 'class.manage' | 'teachers.manage';

const VIEW: Action[] = ['centres.view', 'students.view', 'results.view', 'reports.view'];
const ADMIN: Action[] = [...VIEW, 'org.manage', 'users.manage', 'setup.manage', 'students.edit', 'students.approve', 'students.import', 'marks.enter', 'marks.import', 'marks.adjust', 'ranking.run', 'grades.manage', 'position.override', 'results.publish', 'documents.print', 'audit.view', 'class.manage'];
const MAP: Record<Role, ReadonlySet<Action>> = {
  owner: new Set(ADMIN), admin: new Set(ADMIN),
  zone_coordinator: new Set([...VIEW, 'students.approve']),
  centre_admin: new Set([...VIEW, 'documents.print', 'class.manage', 'teachers.manage']),
  centre_staff: new Set(['students.view', 'results.view', 'class.manage']),
  examiner: new Set([...VIEW, 'marks.enter', 'marks.import', 'ranking.run', 'grades.manage']),
  viewer: new Set(VIEW),
};
// In a championship centres and their teachers only look: own students, results, positions and own rank. Their own class (students, teachers, copies) they run themselves.
export const can = (role: string | null | undefined, action: Action) => !!role && Object.hasOwn(MAP, role) && MAP[role as Role].has(action);
export const isCentre = (role: Role) => role === 'centre_admin' || role === 'centre_staff';
