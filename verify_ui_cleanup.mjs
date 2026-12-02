import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const PREVIEW_PORT = 4173;
const CDP_PORT = 9223;
const CHROME_BIN =
  '/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell';
const SUPABASE_REF = 'smvrxegaflfmdqwkclwa';
const USER_ID = '11111111-1111-4111-8111-111111111111';
const BIZ_ID = '22222222-2222-4222-8222-222222222222';
const BRANCH_ID = '33333333-3333-4333-8333-333333333333';
const ACC_ID = '44444444-4444-4444-8444-444444444444';
const PROD_ID = '66666666-6666-4666-8666-666666666666';

const MOCK_USER = {
  id: USER_ID,
  aud: 'authenticated',
  role: 'authenticated',
  email: 'owner@protiva.test',
  email_confirmed_at: '2026-01-01T00:00:00.000Z',
  user_metadata: { full_name: 'Demo Owner' },
  app_metadata: { provider: 'email', providers: ['email'] },
  created_at: '2026-01-01T00:00:00.000Z',
};

const MOCK_SESSION = {
  access_token: 'mock-access-token',
  token_type: 'bearer',
  expires_in: 360000,
  expires_at: Math.floor(Date.now() / 1000) + 360000,
  refresh_token: 'mock-refresh-token',
  user: MOCK_USER,
};

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

async function waitForHttp(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {}
    await sleep(200);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

class CDPClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.handlers = new Map();
  }

  async connect() {
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', evt => {
      const msg = JSON.parse(String(evt.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(`${msg.error.code}: ${msg.error.message}`));
        else resolve(msg.result);
      } else if (msg.method) {
        const list = this.handlers.get(msg.method) || [];
        list.forEach(fn => {
          try {
            fn(msg.params);
          } catch (e) {
            console.error('CDP handler error:', e);
          }
        });
      }
    });
  }

  on(method, fn) {
    const list = this.handlers.get(method) || [];
    list.push(fn);
    this.handlers.set(method, list);
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(
        `Runtime eval error: ${res.exceptionDetails.text} ${JSON.stringify(res.exceptionDetails.exception || {})}`
      );
    }
    return res.result?.value;
  }

  close() {
    try {
      this.ws.close();
    } catch {}
  }
}

function buildSupabaseResponse(urlStr, method, headers, bodyText) {
  const url = new URL(urlStr);
  const path = url.pathname;
  const accept = (headers['accept'] || headers['Accept'] || '').toLowerCase();
  const isSingle = accept.includes('vnd.pgrst.object+json');

  const json = (status, data) => ({
    status,
    headers: [
      { name: 'content-type', value: 'application/json; charset=utf-8' },
      { name: 'access-control-allow-origin', value: '*' },
      { name: 'access-control-allow-headers', value: '*' },
    ],
    body: JSON.stringify(data),
  });

  if (method === 'OPTIONS') {
    return {
      status: 204,
      headers: [
        { name: 'access-control-allow-origin', value: '*' },
        { name: 'access-control-allow-methods', value: 'GET,POST,PATCH,PUT,DELETE,OPTIONS' },
        { name: 'access-control-allow-headers', value: '*' },
      ],
      body: '',
    };
  }

  if (path.startsWith('/auth/v1/user')) {
    return json(200, MOCK_USER);
  }
  if (path.startsWith('/auth/v1/token')) {
    return json(200, MOCK_SESSION);
  }

  if (path === '/rest/v1/rpc/get_my_business_memberships') {
    return json(200, [
      {
        business_id: BIZ_ID,
        business_name: 'Protiva Demo Mart',
        role: 'super_admin',
        membership_status: 'active',
        is_default: true,
      },
    ]);
  }
  if (path === '/rest/v1/rpc/get_my_rbac_context') {
    return json(200, {
      allowed: true,
      role: 'super_admin',
      business_id: BIZ_ID,
      employee_id: null,
      branch_id: BRANCH_ID,
    });
  }
  if (path === '/rest/v1/rpc/get_business_protection_status') {
    return json(200, {
      strict_discount_protection: false,
      offline_sales_enabled: true,
      has_admin_override_pin: false,
    });
  }
  if (path === '/rest/v1/rpc/complete_sale_transaction') {
    const parsed = bodyText ? JSON.parse(bodyText) : {};
    const inv = parsed?.p_sale?.invoice_number || 'INV-TEST-001';
    return json(200, {
      sale_id: '55555555-5555-4555-8555-555555555555',
      invoice_number: inv,
      idempotent_hit: false,
    });
  }
  if (path.startsWith('/rest/v1/rpc/')) {
    return json(200, []);
  }

  if (path === '/rest/v1/user_profiles') {
    const row = {
      id: USER_ID,
      email: 'owner@protiva.test',
      full_name: 'Demo Owner',
      last_active_business_id: BIZ_ID,
      preferences: { language: 'en', voiceAssistant: { enabled: false } },
    };
    return json(200, isSingle ? row : [row]);
  }

  if (path === '/rest/v1/businesses') {
    const row = {
      id: BIZ_ID,
      name: 'Protiva Demo Mart',
      owner_name: 'Demo Owner',
      tagline: 'Quality Retail',
      address: 'Dhaka, Bangladesh',
      phone: '01700000000',
      email: 'owner@protiva.test',
      currency: '৳',
      language: 'en',
      invoice_format: 'thermal',
      business_type: 'general',
      vat_tax_rate: 0,
      offline_sales_enabled: true,
      strict_discount_protection: false,
      status: 'active',
    };
    return json(200, isSingle ? row : [row]);
  }

  if (path === '/rest/v1/branches') {
    return json(200, [
      {
        id: BRANCH_ID,
        business_id: BIZ_ID,
        name: 'Main Branch',
        location: 'Dhaka',
        mobile: '01700000000',
        is_main: true,
        created_at: '2026-01-01T00:00:00.000Z',
      },
    ]);
  }

  if (path === '/rest/v1/categories') {
    return json(200, [
      { id: 'cat-1', business_id: BIZ_ID, name: 'Apparel', slug: 'apparel' },
    ]);
  }

  if (path === '/rest/v1/products') {
    return json(200, [
      {
        id: PROD_ID,
        business_id: BIZ_ID,
        branch_id: BRANCH_ID,
        name: 'Cotton Panjabi',
        sku: 'SKU-PNJ-01',
        barcode: '894000123456',
        category_name: 'Apparel',
        purchase_price: 800,
        sale_price: 1200,
        current_stock: 25,
        min_stock_alert: 3,
        unit: 'pcs',
        is_active: true,
        has_variants: false,
        product_variants: [],
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-01T00:00:00.000Z',
      },
    ]);
  }

  if (path === '/rest/v1/customers') {
    return json(200, [
      {
        id: '77777777-7777-4777-8777-777777777777',
        business_id: BIZ_ID,
        name: 'Rahim Mia',
        mobile: '01711111111',
        customer_type: 'retail',
        opening_due: 0,
        current_due: 0,
        credit_limit: 50000,
        total_purchase: 0,
        total_paid: 0,
        created_at: '2026-01-01T00:00:00.000Z',
      },
    ]);
  }

  if (path === '/rest/v1/accounts') {
    return json(200, [
      {
        id: ACC_ID,
        business_id: BIZ_ID,
        name: 'Cash Drawer',
        type: 'cash',
        balance: 50000,
        is_default: true,
        created_at: '2026-01-01T00:00:00.000Z',
      },
    ]);
  }

  if (isSingle) {
    return json(406, {
      code: 'PGRST116',
      details: 'The result contains 0 rows',
      hint: null,
      message: 'JSON object requested, multiple (or no) rows returned',
    });
  }

  return json(200, []);
}

async function run() {
  fs.rmSync('/tmp/cdp-verify-profile', { recursive: true, force: true });

  const previewProc = spawn(
    'npx',
    ['vite', 'preview', '--host', '127.0.0.1', '--port', String(PREVIEW_PORT), '--strictPort'],
    { cwd: '/app/applet', stdio: ['ignore', 'pipe', 'pipe'] }
  );

  const chromeProc = spawn(
    CHROME_BIN,
    [
      '--headless',
      '--no-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      `--remote-debugging-port=${CDP_PORT}`,
      '--user-data-dir=/tmp/cdp-verify-profile',
      'about:blank',
    ],
    { cwd: '/app/applet', stdio: ['ignore', 'pipe', 'pipe'] }
  );

  let cdp = null;
  const consoleErrors = [];
  const pageExceptions = [];

  try {
    await waitForHttp(`http://127.0.0.1:${PREVIEW_PORT}/`);
    await waitForHttp(`http://127.0.0.1:${CDP_PORT}/json/version`);

    const targetsRes = await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`);
    const targets = await targetsRes.json();
    const pageTarget = targets.find(t => t.type === 'page') || targets[0];
    assert.ok(pageTarget?.webSocketDebuggerUrl, 'No CDP page target found');

    cdp = new CDPClient(pageTarget.webSocketDebuggerUrl);
    await cdp.connect();

    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Fetch.enable', {
      patterns: [{ urlPattern: `*${SUPABASE_REF}.supabase.co*`, requestStage: 'Request' }],
    });

    cdp.on('Runtime.exceptionThrown', params => {
      pageExceptions.push(params?.exceptionDetails?.text || 'Unknown exception');
    });

    cdp.on('Runtime.consoleAPICalled', params => {
      if (params.type === 'error') {
        const text = (params.args || []).map(a => a.value ?? a.description ?? '').join(' ');
        if (!text.includes('WebSocket')) consoleErrors.push(text);
      }
    });

    let refreshRequestHits = 0;
    cdp.on('Fetch.requestPaused', async params => {
      const { requestId, request } = params;
      if (request.url.includes('/rest/v1/products')) {
        refreshRequestHits++;
      }
      const resp = buildSupabaseResponse(
        request.url,
        request.method,
        request.headers || {},
        request.postData
      );
      await cdp.send('Fetch.fulfillRequest', {
        requestId,
        responseCode: resp.status,
        responseHeaders: resp.headers,
        body: Buffer.from(resp.body, 'utf8').toString('base64'),
      });
    });

    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `
        window.__PROTIVA_PUBLIC_CONFIG__ = {
          VITE_SUPABASE_URL: 'https://${SUPABASE_REF}.supabase.co',
          VITE_SUPABASE_ANON_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoiYW5vbiJ9.mock'
        };
        localStorage.setItem('sb-${SUPABASE_REF}-auth-token', ${JSON.stringify(
          JSON.stringify(MOCK_SESSION)
        )});
      `,
    });

    // 1. Desktop (1440x900)
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });

    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${PREVIEW_PORT}/` });

    // Wait for dashboard & header to mount
    for (let i = 0; i < 40; i++) {
      const ready = await cdp.eval(
        `Boolean(document.querySelector('header') && !document.body.innerText.includes('Loading your'))`
      );
      if (ready) break;
      await sleep(250);
    }

    const desktopHeaderCheck = await cdp.eval(`(() => {
      const header = document.querySelector('header');
      if (!header) return { ok: false, reason: 'No header', body: document.body.innerText.slice(0, 400) };
      const clock = header.querySelector('[data-testid="dhaka-live-clock"]');
      const hasAmPm = /\\b\\d{1,2}:\\d{2}:\\d{2}\\s*(AM|PM)?\\b/i.test(header.innerText);
      const overflow = document.documentElement.scrollWidth > window.innerWidth;
      const controls = Array.from(header.querySelectorAll('button, select, [data-testid="header-user-profile"]'))
        .filter(el => el.offsetParent !== null)
        .map(el => ({
          label: (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 30),
          rect: el.getBoundingClientRect()
        }));
      let overlaps = [];
      for (let i = 0; i < controls.length; i++) {
        for (let j = i + 1; j < controls.length; j++) {
          const a = controls[i].rect;
          const b = controls[j].rect;
          const nested = header.contains(document.elementFromPoint(a.left + 1, a.top + 1));
          const xOverlap = Math.min(a.right, b.right) - Math.max(a.left, b.left);
          const yOverlap = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          if (xOverlap > 2 && yOverlap > 2) {
            // Skip parent-child wrappers (e.g. select inside branch box)
            const elA = Array.from(header.querySelectorAll('button, select, [data-testid="header-user-profile"]')).filter(e => e.offsetParent !== null)[i];
            const elB = Array.from(header.querySelectorAll('button, select, [data-testid="header-user-profile"]')).filter(e => e.offsetParent !== null)[j];
            if (!elA.contains(elB) && !elB.contains(elA)) {
              overlaps.push([controls[i].label, controls[j].label]);
            }
          }
        }
      }
      return {
        ok: true,
        mode: header.getAttribute('data-header-mode'),
        hasClockEl: Boolean(clock),
        hasAmPm,
        overflow,
        overlaps,
        hasRefreshBtn: Boolean(header.querySelector('[aria-label="Refresh Data"]')),
        hasBranchSelect: Boolean(header.querySelector('[aria-label="Select Branch"]')),
        hasNotifBtn: Boolean(header.querySelector('[aria-label="Notifications"]')),
        hasLogoutBtn: Boolean(header.querySelector('[aria-label="Logout"]')),
        hasProfile: Boolean(header.querySelector('[data-testid="header-user-profile"]')),
      };
    })()`);

    console.log('Desktop Header Check:', desktopHeaderCheck);
    assert.equal(desktopHeaderCheck.ok, true);
    assert.equal(desktopHeaderCheck.mode, 'desktop');
    assert.equal(desktopHeaderCheck.hasClockEl, false, 'DhakaClock must not render in header');
    assert.equal(desktopHeaderCheck.hasAmPm, false, 'Header must not show live clock digits');
    assert.equal(desktopHeaderCheck.overflow, false, 'Desktop must have zero horizontal overflow');
    assert.deepEqual(desktopHeaderCheck.overlaps, [], 'Desktop header controls must not overlap');
    assert.equal(desktopHeaderCheck.hasRefreshBtn, true);
    assert.equal(desktopHeaderCheck.hasBranchSelect, true);
    assert.equal(desktopHeaderCheck.hasNotifBtn, true);
    assert.equal(desktopHeaderCheck.hasLogoutBtn, true);
    assert.equal(desktopHeaderCheck.hasProfile, true);

    // 2. Navigate to POS tab and test silent Refresh
    await cdp.eval(`(() => {
      const posBtn = Array.from(document.querySelectorAll('header button')).find(b => b.textContent?.includes('New Sale (POS)'));
      if (!posBtn) throw new Error('POS button not found');
      posBtn.click();
    })()`);

    for (let i = 0; i < 30; i++) {
      const hasProduct = await cdp.eval(`document.body.innerText.includes('Cotton Panjabi')`);
      if (hasProduct) break;
      await sleep(200);
    }

    const preRefreshHits = refreshRequestHits;
    await cdp.eval(`document.querySelector('[aria-label="Refresh Data"]').click()`);
    await sleep(900);

    const afterRefreshCheck = await cdp.eval(`(() => {
      const toasts = Array.from(document.querySelectorAll('[role="status"], [role="alert"]'))
        .map(el => el.textContent?.trim() || '');
      const bodyText = document.body.innerText;
      return {
        stillOnPOS: bodyText.includes('Cotton Panjabi') && bodyText.includes('Complete Sale'),
        stillLoggedIn: Boolean(document.querySelector('[data-testid="header-user-profile"]')),
        toasts,
        hasSuccessBanner: bodyText.includes('All records refreshed cleanly') || bodyText.includes('Data refreshed cleanly'),
      };
    })()`);

    console.log('After Silent Refresh Check:', afterRefreshCheck);
    assert.ok(refreshRequestHits > preRefreshHits, 'Refresh must trigger data fetch');
    assert.equal(afterRefreshCheck.stillOnPOS, true, 'Refresh must preserve POS page');
    assert.equal(afterRefreshCheck.stillLoggedIn, true, 'Refresh must not log user out');
    assert.equal(afterRefreshCheck.hasSuccessBanner, false, 'Refresh must not show sync success banner');
    assert.deepEqual(afterRefreshCheck.toasts, [], 'Refresh must not show floating success toast');

    // 3. Add product to POS cart -> Complete Sale -> Verify NO "Sale Completed!" toast & InvoiceModal opens cleanly
    await cdp.eval(`(() => {
      const h4 = Array.from(document.querySelectorAll('h4')).find(el => el.textContent?.includes('Cotton Panjabi'));
      const card = h4?.closest('.cursor-pointer');
      if (!card) throw new Error('Product card not found');
      card.click();
    })()`);
    await sleep(300);

    await cdp.eval(`(() => {
      const btn = Array.from(document.querySelectorAll('button')).find(b => b.textContent?.includes('Complete Sale & Print'));
      if (!btn) throw new Error('Complete Sale button not found');
      btn.click();
    })()`);

    for (let i = 0; i < 30; i++) {
      const invOpen = await cdp.eval(`document.body.innerText.includes('Invoice Details')`);
      if (invOpen) break;
      await sleep(200);
    }

    const afterSaleCheck = await cdp.eval(`(() => {
      const bodyText = document.body.innerText;
      const toasts = Array.from(document.querySelectorAll('[role="status"], [role="alert"]'))
        .map(el => el.textContent?.trim() || '');
      return {
        invoiceModalVisible: bodyText.includes('Invoice Details') && bodyText.includes('Cotton Panjabi'),
        hasSaleCompletedToast: bodyText.includes('Sale Completed!'),
        toasts,
      };
    })()`);

    console.log('After POS Sale Check:', afterSaleCheck);
    assert.equal(afterSaleCheck.invoiceModalVisible, true, 'Invoice modal must open on sale completion');
    assert.equal(afterSaleCheck.hasSaleCompletedToast, false, 'Must NOT show floating Sale Completed! popup');
    assert.deepEqual(afterSaleCheck.toasts, [], 'No routine success toast after sale completion');

    // Close InvoiceModal and verify no stale toast remains
    await cdp.eval(`(() => {
      const closeBtn = document.querySelector('[aria-label="Close invoice modal"]');
      if (!closeBtn) throw new Error('Close invoice modal button not found');
      closeBtn.click();
    })()`);
    await sleep(250);

    const afterCloseInvoiceCheck = await cdp.eval(`(() => ({
      invoiceClosed: !document.body.innerText.includes('Invoice Details'),
      toasts: Array.from(document.querySelectorAll('[role="status"], [role="alert"]')).map(el => el.textContent?.trim() || ''),
    }))()`);
    console.log('After Invoice Close Check:', afterCloseInvoiceCheck);
    assert.equal(afterCloseInvoiceCheck.invoiceClosed, true);
    assert.deepEqual(afterCloseInvoiceCheck.toasts, []);

    // 4. Verify essential warning notification still works (due sale without customer triggers warning)
    await cdp.eval(`(() => {
      const h4 = Array.from(document.querySelectorAll('h4')).find(el => el.textContent?.includes('Cotton Panjabi'));
      const card = h4?.closest('.cursor-pointer');
      if (!card) throw new Error('Product card not found for warning test');
      card.click();
    })()`);
    await sleep(250);

    await cdp.eval(`(() => {
      const dueBtn = Array.from(document.querySelectorAll('button')).find(b => (b.textContent || '').trim().toLowerCase() === 'due');
      if (!dueBtn) throw new Error('Due payment button not found');
      dueBtn.click();
    })()`);
    await sleep(150);

    await cdp.eval(`(() => {
      const btn = Array.from(document.querySelectorAll('button')).find(b => b.textContent?.includes('Complete Sale & Print'));
      if (!btn) throw new Error('Complete Sale button not found for warning test');
      btn.click();
    })()`);
    await sleep(250);

    const warningCheck = await cdp.eval(`(() => {
      const alerts = Array.from(document.querySelectorAll('[role="alert"]')).map(el => el.textContent?.trim() || '');
      return { alerts };
    })()`);
    console.log('Essential Warning Check:', warningCheck);
    assert.ok(
      warningCheck.alerts.some(t => t.includes('Customer selection required') || t.includes('POS Notice')),
      'Warning notifications must remain visible'
    );

    // 5. Tablet (768x1024) header & overflow check
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 768,
      height: 1024,
      deviceScaleFactor: 1,
      mobile: true,
    });
    await sleep(400);

    const tabletCheck = await cdp.eval(`(() => {
      const header = document.querySelector('header');
      return {
        mode: header?.getAttribute('data-header-mode'),
        hasClockEl: Boolean(header?.querySelector('[data-testid="dhaka-live-clock"]')),
        overflow: document.documentElement.scrollWidth > window.innerWidth,
        hasMoreBtn: Boolean(header?.querySelector('[aria-label="More header controls"]')),
      };
    })()`);
    console.log('Tablet Check:', tabletCheck);
    assert.equal(tabletCheck.mode, 'tablet');
    assert.equal(tabletCheck.hasClockEl, false);
    assert.equal(tabletCheck.overflow, false, 'Tablet must have zero horizontal overflow');
    assert.equal(tabletCheck.hasMoreBtn, true);

    // 6. Mobile (360x800) header & overflow check + silent Refresh via More menu
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 360,
      height: 800,
      deviceScaleFactor: 2,
      mobile: true,
    });
    await sleep(400);

    const mobileCheck = await cdp.eval(`(() => {
      const header = document.querySelector('header');
      return {
        mode: header?.getAttribute('data-header-mode'),
        hasClockEl: Boolean(header?.querySelector('[data-testid="dhaka-live-clock"]')),
        overflow: document.documentElement.scrollWidth > window.innerWidth,
        hasMoreBtn: Boolean(header?.querySelector('[aria-label="More header controls"]')),
      };
    })()`);
    console.log('Mobile Check:', mobileCheck);
    assert.equal(mobileCheck.mode, 'mobile');
    assert.equal(mobileCheck.hasClockEl, false);
    assert.equal(mobileCheck.overflow, false, 'Mobile must have zero horizontal overflow');
    assert.equal(mobileCheck.hasMoreBtn, true);

    // Test Mobile More -> Refresh Data stays silent
    await cdp.eval(`document.querySelector('[aria-label="More header controls"]').click()`);
    await sleep(200);
    await cdp.eval(`(() => {
      const btn = Array.from(document.querySelectorAll('[data-testid="header-more-dropdown"] button'))
        .find(b => b.textContent?.includes('Refresh Data'));
      if (!btn) throw new Error('Mobile Refresh Data button not found');
      btn.click();
    })()`);
    await sleep(700);
    const mobileRefreshToasts = await cdp.eval(`Array.from(document.querySelectorAll('[role="status"]')).map(e => e.textContent?.trim() || '')`);
    assert.deepEqual(mobileRefreshToasts, [], 'Mobile refresh must not show success toast');

    assert.deepEqual(pageExceptions, [], `Uncaught page exceptions: ${pageExceptions.join('; ')}`);
    assert.deepEqual(consoleErrors, [], `Console errors: ${consoleErrors.join('; ')}`);

    console.log('✅ All browser UI cleanup & notification checks passed across Desktop, Tablet, and Mobile!');
  } finally {
    if (cdp) cdp.close();
    chromeProc.kill('SIGKILL');
    previewProc.kill('SIGKILL');
    fs.rmSync('/tmp/cdp-verify-profile', { recursive: true, force: true });
  }
}

run().catch(err => {
  console.error('❌ Verification failed:', err);
  process.exit(1);
});
