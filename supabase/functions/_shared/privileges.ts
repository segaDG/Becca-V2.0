// BECCA — Shared privilege logic for Edge Functions.
//
// PENTING: ini DUPLIKASI yang harus tetap sinkron manual dengan
// js/auth.js (_defaultPrivileges, _roleBase, _getPrivileges, can()).
// App ini tidak punya build step/shared module antara browser dan Deno,
// jadi tidak ada cara menghindari duplikasi ini. Kalau _defaultPrivileges
// atau _roleBase di js/auth.js berubah, update juga di sini.

export const DEFAULT_PRIVILEGES: Record<string, Record<string, string | boolean>> = {
  superadmin: { all: true },
  admin:    { dashboard:'view', order:'all', invoice:'all', customer:'all', employee:'all', emp_finance:'all', inventory:'all', kas:'all', ap:'all', po:'all', task:'all', 'daily-order':'all', delivery:'all', menu:'all', chat:'all', personal:'all', report:'view', settings:'all', news:'all', haccp:'all' },
  finance:  { dashboard:'view', kas:'all', ap:'view', po:'view', employee:'view', emp_finance:'all', chat:'all', personal:'all', report:'view', news:'view' },
  operator: { dashboard:'view', order:'all', invoice:'view', customer:'view', inventory:'all', kas:'view', ap:'view', po:'all', task:'all', 'daily-order':'all', delivery:'all', menu:'all', chat:'all', personal:'all', report:'view', news:'view', haccp:'all' },
  viewer:   { dashboard:'view', order:'view', invoice:'view', customer:'view', chat:'all', personal:'all', report:'view', news:'view', haccp:'view' },
};

export const ROLE_BASE: Record<string, string> = {
  admin_1:'admin', admin_2:'admin',
  kepala_dapur:'operator', service_captain:'operator', service_leader:'operator',
  gudang:'operator', finance:'finance',
};

/** Mirror persis dari Auth._getPrivileges(role) di js/auth.js */
export function getPrivileges(
  role: string,
  customPrivileges: Record<string, Record<string, string>> | null | undefined
): Record<string, string | boolean> {
  const baseRole = DEFAULT_PRIVILEGES[role] ? role : (ROLE_BASE[role] || 'operator');
  const defaults = DEFAULT_PRIVILEGES[baseRole] || DEFAULT_PRIVILEGES.operator;
  const custom = customPrivileges;
  if (custom && custom[role] && Object.keys(custom[role]).length > 0) {
    const merged: Record<string, string | boolean> = { ...defaults };
    for (const [k, v] of Object.entries(custom[role])) {
      if (v === 'all' || v === 'view' || v === 'none') merged[k] = v;
      // '' (empty) = skip, keep default — sama seperti js/auth.js
    }
    return merged;
  }
  return defaults;
}

/** Mirror persis dari Auth.can(feature, action) di js/auth.js */
export function can(
  role: string,
  customPrivileges: Record<string, Record<string, string>> | null | undefined,
  feature: string,
  action: 'view' | 'all' = 'view'
): boolean {
  const priv = getPrivileges(role, customPrivileges);
  if (priv.all) return true;
  const p = priv[feature];
  if (!p || p === 'none' || p === '') return false;
  if (p === 'all') return true;
  if (p === 'view' && action === 'view') return true;
  return false;
}
