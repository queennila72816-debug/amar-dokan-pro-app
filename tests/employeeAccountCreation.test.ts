import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  DEFAULT_ROLE_TEMPLATES,
  getDefaultRoleTemplate,
  hasMatrixPermission,
  isSalesmanOrCashierRole,
  normalizeRoleKey,
  roleKeyToLegacyUserRole,
} from '../src/utils/rbacDefaults';

const memoryStorage = new Map<string, string>();
if (typeof (globalThis as any).localStorage === 'undefined') {
  (globalThis as any).localStorage = {
    getItem: (k: string) => memoryStorage.get(k) ?? null,
    setItem: (k: string, v: string) => {
      memoryStorage.set(k, String(v));
    },
    removeItem: (k: string) => {
      memoryStorage.delete(k);
    },
    clear: () => {
      memoryStorage.clear();
    },
  };
}
if (typeof (globalThis as any).window === 'undefined') {
  (globalThis as any).window = {
    localStorage: (globalThis as any).localStorage,
    location: { origin: 'https://protiva.queennila72816.workers.dev' },
  };
}

// Hydrate mock public Supabase config before importing client/services
(globalThis as any).__PROTIVA_PUBLIC_CONFIG__ = {
  VITE_SUPABASE_URL: 'https://unit-test-project.supabase.co',
  VITE_SUPABASE_ANON_KEY: 'unit_test_anon_key_123456',
};

const { staffRbacService } = await import('../src/services/staffRbacService');
const supabaseMod = await import('../src/lib/supabase');
const globalClient = (globalThis as any).__adpSupabaseClient;

assert.equal(supabaseMod.isSupabaseConfigured, true, 'Supabase client must be configured in test harness');

// ============================================================================
// 1. Role Mapping & Permissions (Super Admin, Owner, Manager, Salesman, Storekeeper)
// ============================================================================
const roleChecks = [
  { input: 'Super Admin', expectedKey: 'super_admin' },
  { input: 'super_admin', expectedKey: 'super_admin' },
  { input: 'owner', expectedKey: 'super_admin' },
  { input: 'Owner', expectedKey: 'super_admin' },
  { input: 'manager', expectedKey: 'store_manager' },
  { input: 'Manager', expectedKey: 'store_manager' },
  { input: 'salesman', expectedKey: 'salesman' },
  { input: 'Salesman', expectedKey: 'salesman' },
  { input: 'storekeeper', expectedKey: 'inventory_manager' },
  { input: 'Storekeeper', expectedKey: 'inventory_manager' },
];
for (const rc of roleChecks) {
  assert.equal(normalizeRoleKey(rc.input.toLowerCase()), rc.expectedKey);
}
assert.equal(roleKeyToLegacyUserRole('super_admin'), 'owner');
assert.equal(roleKeyToLegacyUserRole('store_manager'), 'manager');
assert.equal(roleKeyToLegacyUserRole('salesman'), 'salesman');
assert.equal(roleKeyToLegacyUserRole('inventory_manager'), 'storekeeper');

const ownerTpl = getDefaultRoleTemplate('owner');
const managerTpl = getDefaultRoleTemplate('manager');
const salesmanTpl = getDefaultRoleTemplate('salesman');
const storekeeperTpl = getDefaultRoleTemplate('storekeeper');

assert.equal(hasMatrixPermission(ownerTpl.permissions, 'owner', 'user_management', 'create'), true);
assert.equal(hasMatrixPermission(managerTpl.permissions, 'manager', 'user_management', 'create'), false);
assert.equal(hasMatrixPermission(salesmanTpl.permissions, 'salesman', 'user_management', 'view'), false);
assert.equal(hasMatrixPermission(salesmanTpl.permissions, 'salesman', 'application_settings', 'view'), false);
assert.equal(hasMatrixPermission(storekeeperTpl.permissions, 'storekeeper', 'stock_management', 'create'), true);
assert.equal(isSalesmanOrCashierRole('salesman'), true);
assert.equal(isSalesmanOrCashierRole('owner'), false);
assert.ok(DEFAULT_ROLE_TEMPLATES.length >= 5);

// ============================================================================
// 2. Security & Parity Static Audit (No leaked service-role secrets in frontend)
// ============================================================================
const serverSrc = fs.readFileSync('server.ts', 'utf8');
const edgeSrc = fs.readFileSync('supabase/functions/manage-staff-user/index.ts', 'utf8');
const staffSvcSrc = fs.readFileSync('src/services/staffRbacService.ts', 'utf8');
const viteCfgSrc = fs.readFileSync('vite.config.ts', 'utf8');
const uiSrc = fs.readFileSync('src/components/users/UserStaffManagementView.tsx', 'utf8');
const wranglerSrc = fs.readFileSync('wrangler.toml', 'utf8');

assert.ok(
  !/VITE_SUPABASE_SERVICE_ROLE_KEY/.test(serverSrc + edgeSrc + staffSvcSrc + viteCfgSrc + uiSrc),
  'Service role key must never use VITE_ prefix'
);
assert.ok(
  !/process\.env\.SUPABASE_SERVICE_ROLE_KEY/.test(staffSvcSrc + uiSrc),
  'Frontend code must never reference process.env.SUPABASE_SERVICE_ROLE_KEY'
);

for (const [label, src] of [
  ['server.ts', serverSrc],
  ['manage-staff-user/index.ts', edgeSrc],
] as const) {
  assert.ok(src.includes('auth.admin.createUser'), `${label} must call auth.admin.createUser`);
  assert.ok(src.includes('email_confirm: true'), `${label} must set email_confirm: true`);
  assert.ok(src.includes('DUPLICATE_USERNAME'), `${label} must reject duplicate username`);
  assert.ok(src.includes('DUPLICATE_EMPLOYEE_ID'), `${label} must reject duplicate employee ID`);
  assert.ok(src.includes('DUPLICATE_PHONE'), `${label} must reject duplicate phone`);
  assert.ok(src.includes('DUPLICATE_EMAIL'), `${label} must reject duplicate email`);
  assert.ok(src.includes('UNAUTHORIZED_BRANCH'), `${label} must reject unauthorized branch access`);
  assert.ok(src.includes('callerCanAssignBranch'), `${label} must verify non-owner branch access`);
  assert.ok(src.includes('staff_branch_access'), `${label} must sync default staff_branch_access`);
  assert.ok(src.includes('email_confirmed_at'), `${label} must verify email confirmation`);
  assert.ok(src.includes('empInserted.user_id !== authUserId'), `${label} must verify employee Auth link`);
  assert.ok(src.includes('auth.admin.deleteUser'), `${label} must rollback Auth user on DB failure`);
}

assert.ok(
  edgeSrc.includes("capacitor://localhost") && edgeSrc.includes("ionic://localhost"),
  'Edge Function CORS must support mobile Capacitor/Ionic origins'
);
assert.ok(
  wranglerSrc.includes('[assets]'),
  'Confirmed wrangler.toml static assets configuration is inspected accurately'
);

// ============================================================================
// 3. Employee Lifecycle Simulation via staffRbacService (with mocked network)
// ============================================================================
const BIZ_ID = '11111111-1111-4111-8111-111111111111';
const BRANCH_ID = '22222222-2222-4222-8222-222222222222';
const ROLE_ID = '33333333-3333-4333-8333-333333333333';
const AUTH_UID = '44444444-4444-4444-8444-444444444444';
const EMP_ID = '55555555-5555-4555-8555-555555555555';

const origFetch = globalThis.fetch;
const origGetSession = globalClient.auth.getSession.bind(globalClient.auth);
const origInvoke = globalClient.functions.invoke.bind(globalClient.functions);
const origRpc = globalClient.rpc.bind(globalClient);
const origFrom = globalClient.from.bind(globalClient);

const makeSession = (token: string | null) => ({
  data: {
    session: token
      ? {
          access_token: token,
          expires_at: Math.floor(Date.now() / 1000) + 3600,
          user: { id: '99999999-9999-4999-8999-999999999999' },
        }
      : null,
  },
  error: null,
});

const basePayload = {
  fullName: 'Karim Ahmed',
  employeeCode: 'EMP-101',
  phone: '01711223344',
  email: '',
  username: 'karim_sales',
  password: 'StrongPassword123!',
  roleId: ROLE_ID,
  roleKey: 'salesman',
  roleName: 'Salesman',
  position: 'Senior Salesman',
  salary: 18000,
  joiningDate: '2026-12-23',
  accountStatus: 'active' as const,
  branchId: BRANCH_ID,
  branchName: 'Main Branch',
};

try {
  // 3.0 Invalid or mismatched businessId in cloud mode must fail immediately (never fall back to local mode)
  await assert.rejects(
    () => staffRbacService.createEmployeeAccount(basePayload, 'local'),
    /no valid active business/i
  );
  await assert.rejects(
    () => staffRbacService.createEmployeeAccount(basePayload, BRANCH_ID, '99999999-9999-4999-8999-999999999999'),
    /cannot match branch id/i
  );
  await assert.rejects(
    () =>
      staffRbacService.createEmployeeAccount(
        basePayload,
        '99999999-9999-4999-8999-999999999999',
        '99999999-9999-4999-8999-999999999999'
      ),
    /cannot match user id/i
  );

  // 3.0b Verify subscriptionService.fetchMyBusinessMemberships handles camelCase RPC payload
  const { subscriptionService } = await import('../src/services/subscriptionService');
  globalClient.rpc = async (fn: string) => {
    if (fn === 'get_my_business_memberships') {
      return {
        data: [
          {
            businessId: BIZ_ID,
            businessName: 'Protiva Flagship',
            businessType: 'general',
            businessStatus: 'active',
            isActive: true,
            branchId: BRANCH_ID,
            role: 'owner',
            membershipStatus: 'active',
          },
        ],
        error: null,
      };
    }
    return { data: null, error: null };
  };
  const memberships = await subscriptionService.fetchMyBusinessMemberships('99999999-9999-4999-8999-999999999999');
  assert.equal(memberships.length, 1);
  assert.equal(memberships[0].businessId, BIZ_ID);
  assert.equal(memberships[0].businessName, 'Protiva Flagship');
  assert.equal(memberships[0].branchId, BRANCH_ID);

  // 3a. Missing/expired session must fail clearly (NOT claim backends are unavailable)
  globalClient.auth.getSession = async () => makeSession(null);
  await assert.rejects(
    () => staffRbacService.createEmployeeAccount(basePayload, BIZ_ID),
    /login session has expired or is missing/i
  );

  // 3b. Both /api/staff/create (501 unconfigured) and Edge Function (404 missing) unavailable
  //     -> MUST throw explicit error & MUST NOT silently create a device-local employee!
  memoryStorage.clear();
  globalClient.auth.getSession = async () => makeSession('valid-admin-jwt');
  globalThis.fetch = async (input: any) => {
    const url = String(typeof input === 'string' ? input : input?.url || '');
    if (url.includes('/functions/v1/manage-staff-user')) {
      return new Response(
        JSON.stringify({ code: 'NOT_FOUND', error: 'Requested function was not found' }),
        { status: 404, headers: { 'content-type': 'application/json' } }
      );
    }
    return new Response(
      JSON.stringify({
        code: 'SERVICE_ROLE_NOT_CONFIGURED',
        error: 'Server SUPABASE_SERVICE_ROLE_KEY is not configured.',
      }),
      { status: 501, headers: { 'content-type': 'application/json' } }
    );
  };

  await assert.rejects(
    () => staffRbacService.createEmployeeAccount(basePayload, BIZ_ID),
    (err: Error) =>
      err.message.includes('SUPABASE_SERVICE_ROLE_KEY not set') &&
      err.message.includes('Requested function was not found')
  );
  assert.equal(
    memoryStorage.get(`AMAR_DOKAN_PRO_RBAC_EMPLOYEES_${BIZ_ID}`),
    undefined,
    'Must never silently save a device-local employee when cloud backends are unavailable'
  );

  // 3c. /api/staff/create unavailable (static SPA HTML on Cloudflare Workers),
  //     Edge Function succeeds -> verifies employee + Auth user_id link & preserves all fields
  let capturedEdgeBody: any = null;
  globalThis.fetch = async (input: any, init?: any) => {
    const url = String(typeof input === 'string' ? input : input?.url || '');
    if (url.includes('/functions/v1/manage-staff-user')) {
      capturedEdgeBody = init?.body ? JSON.parse(String(init.body)) : null;
      return new Response(
        JSON.stringify({
          userId: AUTH_UID,
          emailConfirmed: true,
          employee: {
            id: EMP_ID,
            business_id: BIZ_ID,
            branch_id: BRANCH_ID,
            user_id: AUTH_UID,
            employee_code: 'EMP-101',
            name: 'Karim Ahmed',
            username: 'karim_sales',
            email: 'karim_sales@amardokanpro.internal',
            mobile: '01711223344',
            position: 'Senior Salesman',
            role: 'salesman',
            role_id: ROLE_ID,
            role_key: 'salesman',
            salary: 18000,
            joining_date: '2026-12-23',
            status: 'active',
            account_status: 'active',
          },
        }),
        { status: 201, headers: { 'content-type': 'application/json' } }
      );
    }
    return new Response('<!doctype html><html></html>', {
      status: 200,
      headers: { 'content-type': 'text/html' },
    });
  };

  const created = await staffRbacService.createEmployeeAccount(basePayload, BIZ_ID);
  assert.equal(capturedEdgeBody.action, 'create_employee');
  assert.equal(capturedEdgeBody.businessId, BIZ_ID);
  assert.equal(capturedEdgeBody.payload.email, '', 'Optional blank email should be forwarded cleanly');
  assert.equal(created.id, EMP_ID);
  assert.equal(created.userId, AUTH_UID);
  assert.equal(created.employeeCode, 'EMP-101');
  assert.equal(created.username, 'karim_sales');
  assert.equal(created.mobile, '01711223344');
  assert.equal(created.salary, 18000);
  assert.equal(created.branchId, BRANCH_ID);
  assert.equal(created.roleKey, 'salesman');
  assert.equal(created.accountStatus, 'active');

  // 3d. Mismatched userId link in response must be rejected (never report false success)
  globalThis.fetch = async (input: any) => {
    const url = String(typeof input === 'string' ? input : input?.url || '');
    if (url.includes('/functions/v1/manage-staff-user')) {
      return new Response(
        JSON.stringify({
          userId: AUTH_UID,
          employee: {
            id: EMP_ID,
            user_id: '00000000-0000-4000-8000-000000000000',
            name: 'Karim Ahmed',
            role_key: 'salesman',
          },
        }),
        { status: 201, headers: { 'content-type': 'application/json' } }
      );
    }
    return new Response('<!doctype html><html></html>', {
      status: 200,
      headers: { 'content-type': 'text/html' },
    });
  };
  await assert.rejects(
    () => staffRbacService.createEmployeeAccount(basePayload, BIZ_ID),
    /could not verify the linked Supabase Auth user/i
  );

  // 3e. Duplicate username error from Edge Function propagates directly without fallback masking
  globalThis.fetch = async (input: any) => {
    const url = String(typeof input === 'string' ? input : input?.url || '');
    if (url.includes('/functions/v1/manage-staff-user')) {
      return new Response(
        JSON.stringify({
          code: 'DUPLICATE_USERNAME',
          error: 'Username "karim_sales" is already assigned to another staff member.',
        }),
        { status: 409, headers: { 'content-type': 'application/json' } }
      );
    }
    return new Response('<!doctype html><html></html>', {
      status: 200,
      headers: { 'content-type': 'text/html' },
    });
  };
  await assert.rejects(
    () => staffRbacService.createEmployeeAccount(basePayload, BIZ_ID),
    /already assigned to another staff member/i
  );

  // 3f. Login identifier resolution via RPC (username -> internal email)
  globalClient.rpc = async (fn: string, params: any) => {
    if (fn === 'resolve_staff_login_email') {
      assert.equal(params.p_identifier, 'karim_sales');
      return { data: 'karim_sales@amardokanpro.internal', error: null };
    }
    // Simulate RPC unavailable for verifyEmployeeAccess fallback test below
    return { data: null, error: { code: '42883', message: 'function does not exist' } };
  };
  const resolvedEmail = await staffRbacService.resolveLoginIdentifier('karim_sales');
  assert.equal(resolvedEmail, 'karim_sales@amardokanpro.internal');

  // 3g. Inactive employee blocked in verifyEmployeeAccess fallback (employees.account_status)
  const makeSelectChain = (result: any) => {
    const chain: any = {
      select: () => chain,
      eq: () => chain,
      order: () => chain,
      limit: () => chain,
      maybeSingle: async () => result,
    };
    return chain;
  };
  globalClient.from = (table: string) => {
    if (table === 'employees') {
      return makeSelectChain({
        data: {
          id: EMP_ID,
          business_id: BIZ_ID,
          branch_id: BRANCH_ID,
          user_id: AUTH_UID,
          name: 'Karim Ahmed',
          role: 'salesman',
          role_key: 'salesman',
          account_status: 'inactive',
          status: 'inactive',
        },
        error: null,
      });
    }
    return makeSelectChain({ data: null, error: null });
  };
  const inactiveCheck = await staffRbacService.verifyEmployeeAccess(AUTH_UID, BIZ_ID);
  assert.equal(inactiveCheck.allowed, false);
  assert.equal(inactiveCheck.accountStatus, 'inactive');

  // 3h. Suspended business_users membership also blocks login even if employees.account_status is active
  globalClient.from = (table: string) => {
    if (table === 'employees') {
      return makeSelectChain({
        data: {
          id: EMP_ID,
          business_id: BIZ_ID,
          branch_id: BRANCH_ID,
          user_id: AUTH_UID,
          name: 'Karim Ahmed',
          role: 'salesman',
          role_key: 'salesman',
          account_status: 'active',
          status: 'active',
        },
        error: null,
      });
    }
    if (table === 'business_users') {
      return makeSelectChain({ data: { status: 'suspended' }, error: null });
    }
    return makeSelectChain({ data: null, error: null });
  };
  const suspendedMemberCheck = await staffRbacService.verifyEmployeeAccess(AUTH_UID, BIZ_ID);
  assert.equal(suspendedMemberCheck.allowed, false);
  assert.equal(suspendedMemberCheck.accountStatus, 'suspended');

  console.log('PASS: Employee account creation, security, RBAC, rollback contract & lifecycle tests passed.');
} finally {
  globalThis.fetch = origFetch;
  globalClient.auth.getSession = origGetSession;
  globalClient.functions.invoke = origInvoke;
  globalClient.rpc = origRpc;
  globalClient.from = origFrom;
}
