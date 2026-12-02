/* De-demo: Oracle EBS nightly file exchange (exports and imports), Ash's estimating output → draft quote, SSO fallback. */
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const fs = require('fs'); const os = require('os'); const path = require('path');
const B = process.env.BASE_URL || 'http://localhost:3100';
let failures = 0;
const check = (ok, label) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}`); if (!ok) failures++; };
const sql = (q) => execFileSync('psql', [process.env.DATABASE_URL, '-Atc', q]).toString().trim();

(async () => {
  const b = await chromium.launch();
  const errs = [];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oracle-'));
  const p = await (await b.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();
  p.on('response', (r) => { if (r.status() >= 500) errs.push(`${r.status()} ${r.url()}`); });
  await p.goto(B + '/login');
  await p.locator('a', { hasText: 'Microsoft 365' }).click();
  await p.waitForURL(/sso=none/);
  check(/isn't set up/.test(await p.locator('[role=status]').first().textContent()), 'SSO not configured: clear fallback to email code');
  await p.locator('button', { hasText: 'Huda Al-Shehri' }).first().click(); await p.waitForLoadState('networkidle');
  await p.goto(B + '/ops/oracle');
  const from = new Date(Date.now() - 10 * 864e5).toISOString().slice(0, 10), to = new Date(Date.now() + 3 * 36e5).toISOString().slice(0, 10);
  const ts = await p.evaluate(async ([b, f, t]) => (await fetch(`${b}/api/oracle/export/timesheets?from=${f}&to=${t}`)).text(), [B, from, to]);
  check(/^EXPENDITURE_ITEM_DATE,PROJECT_NUMBER,CUSTOMER_PO,EMPLOYEE_NUMBER/.test(ts) && ts.split('\n').length > 50, `timesheet export in Oracle PA format (${ts.split('\n').length - 1} approved lines)`);
  check(!ts.includes('disputed'), 'only lines approved by both sides are exported');
  const ms = await p.evaluate(async ([b, f, t]) => (await fetch(`${b}/api/oracle/export/measurements?from=${f}&to=${t}`)).text(), [B, from, to]);
  check(/^EVENT_DATE,PROJECT_NUMBER,TASK_NUMBER/.test(ms), 'measurement export for billing events');

  const inv = sql("select ref from invoices where status = 'issued' order by ref limit 1");
  const total = sql(`select total from invoices where ref = '${inv}'`);
  fs.writeFileSync(path.join(dir, 'receipts.csv'), `RECEIPT_NUMBER,TRX_NUMBER,RECEIPT_DATE,AMOUNT\nRCPT-90001,${inv},${to},${total}\nRCPT-90002,INV-99-9999,${to},100\n`);
  await p.locator('[data-import-form] select[name=kind]').selectOption('ar_receipts');
  await p.locator('[data-import-form] input[type=file]').setInputFiles(path.join(dir, 'receipts.csv'));
  let u0 = p.url(); await p.locator('[data-import-form] button').click(); await p.waitForURL((u) => u.toString() !== u0);
  check(/1 loaded, 0 already there, 1 failed/.test(await p.locator('[role=status]').first().textContent()), 'Oracle receipts loaded; unknown invoice reported');
  check(sql(`select status from invoices where ref = '${inv}'`) === 'paid', `${inv} marked paid from the Oracle receipt`);
  check(/INV-99-9999/.test(await p.locator('[data-run-failures]').textContent()), 'failed row listed with its reason');
  u0 = p.url(); await p.locator('[data-import-form] select[name=kind]').selectOption('ar_receipts');
  await p.locator('[data-import-form] input[type=file]').setInputFiles(path.join(dir, 'receipts.csv'));
  await p.locator('[data-import-form] button').click(); await p.waitForURL((u) => u.toString() !== u0);
  check(/0 loaded, 1 already there/.test(await p.locator('[role=status]').first().textContent()), 're-running the same file does not duplicate payments');

  fs.writeFileSync(path.join(dir, 'po.csv'), `PO_NUMBER,SUPPLIER,ITEM_DESCRIPTION,QUANTITY,UOM,NEED_BY_DATE,SHIP_TO_SITE\n4500119901,Sample supplier,Ringlock standard 3 m,400,each,${to},SDR\n`);
  await p.locator('[data-import-form] select[name=kind]').selectOption('purchase_orders');
  await p.locator('[data-import-form] input[type=file]').setInputFiles(path.join(dir, 'po.csv'));
  u0 = p.url(); await p.locator('[data-import-form] button').click(); await p.waitForURL((u) => u.toString() !== u0);
  check(sql("select stage from material_shipments where po_no = '4500119901'") === 'ordered', 'Oracle PO becomes a tracked shipment');

  // Estimating package → draft quote (Huda is finance; estimator does this)
  const est = await (await b.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();
  await est.goto(B + '/login'); await est.locator('button', { hasText: 'Rania Haddad' }).first().click(); await est.waitForLoadState('networkidle');
  fs.writeFileSync(path.join(dir, 'estimate.csv'), 'Section,Description,Qty,Unit,Rate\nAccess,"Tube and coupler scaffold, Unit 2 columns",850,m3,42\nAccess,Weekly inspections,12,each,350\nInsulation,"Hot insulation 50 mm, cladding",320,m2,185\n');
  await est.goto(B + '/ops/oracle');
  await est.locator('[data-estimate-form] input[name=title]').fill('Unit 2 TA access and insulation');
  await est.locator('[data-estimate-form] input[type=file]').setInputFiles(path.join(dir, 'estimate.csv'));
  u0 = est.url(); await est.locator('[data-estimate-form] button').click(); await est.waitForURL(/\/ops\/quotes\//);
  check(/created as a draft with 3 lines/.test(await est.locator('[role=status]').first().textContent()), 'estimating package imported as a 3-line draft quote');

  await b.close();
  if (errs.length) { console.log('ERRORS [', errs.join('\n'), ']'); failures++; }
  console.log(failures ? `${failures} failure(s)` : 'ALL PASS');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
