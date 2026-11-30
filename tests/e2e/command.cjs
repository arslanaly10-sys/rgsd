/* Command centre: executive dashboards, drill-down, predictions, daily report, schedules, Power BI export; client scoping. */
const { chromium } = require('playwright');
const B = process.env.BASE_URL || 'http://localhost:3100';
const OUT = process.env.OUT || 'test-results';
let failures = 0;
const check = (ok, label) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}`); if (!ok) failures++; };

(async () => {
  const b = await chromium.launch();
  const errs = [];
  async function login(who) {
    const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 } });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errs.push(`${who} ${e.message}`));
    p.on('response', (r) => { if (r.status() >= 500) errs.push(`${who} ${r.status()} ${r.url()}`); });
    await p.goto(B + '/login');
    await p.locator('button', { hasText: who }).first().click();
    await p.waitForLoadState('networkidle');
    return p;
  }
  const flash = async (p) => ((await p.locator('[role=status]').first().textContent().catch(() => '')) || '').trim();

  const gm = await login('Fahad Al-Rashid');
  await gm.goto(B + '/ops/command');
  check((await gm.locator('[data-kpis] > *').count()) === 7, 'seven headline KPIs');
  check((await gm.locator('svg[role=img]').count()) >= 5, `charts render (${await gm.locator('svg[role=img]').count()})`);
  const line = gm.locator('svg[role=img]').first(); const bb = await line.boundingBox();
  await gm.mouse.move(bb.x + bb.width * 0.5, bb.y + bb.height / 2);
  check(/Invoiced.*SAR.*Collected.*SAR/s.test(await gm.locator('[role=tooltip]').first().textContent()), 'crosshair tooltip lists every series');
  const collected = await gm.locator('[data-kpis] > *', { hasText: 'Collected' }).textContent();
  const rate = Number((collected.match(/(\d+)% of invoiced in period/) || [])[1]);
  check(rate > 40 && (rate <= 100 || /earlier invoices/.test(collected)), `collection rate explained (${rate}%)`);
  check((await gm.locator('[data-site-row]').count()) === 9, 'nine sites in the drill-down table');
  check((await gm.locator('[data-slip]').count()) >= 5 && (await gm.locator('[data-slip] :text("medium"), [data-slip] :text("high")').count()) >= 1, 'programme forecast flags projects at risk');
  // Drill: site → project
  await gm.locator('[data-site-row=KRN] a').first().click();
  await gm.waitForURL(/site=KRN/);
  check(/Command centre · KRN/.test(await gm.locator('h1').textContent()) && (await gm.locator('[data-slip]').count()) === 1, 'drill to KRN: one project');
  await gm.locator('[data-slip] a').first().click();
  await gm.waitForURL(/\/ops\/projects\//);
  check(/Karan/.test(await gm.locator('h1').textContent()), 'drill to the Karan project');
  await gm.goto(B + '/ops/command?days=30');
  check((await gm.locator('a[aria-current=true]', { hasText: '30 days' }).count()) === 1, '30-day period filter');

  // Daily report and schedules
  await gm.goto(B + '/ops/command/daily?site=KRN');
  check((await gm.locator('[data-daily=KRN]').count()) === 1 && /Manpower/.test(await gm.locator('[data-daily=KRN]').textContent()), 'daily site report for KRN');
  await gm.goto(B + '/ops/command/schedules');
  check((await gm.locator('[data-schedule]').count()) >= 3, 'scheduled reports listed');
  const u0 = gm.url();
  await gm.locator('[data-schedule=weekly_exec] button:has-text("Send now")').first().click();
  await gm.waitForURL((u) => u.toString() !== u0);
  check(/written and sent/.test(await flash(gm)), 'weekly executive summary sent now');
  await gm.locator('select[name=kind]').selectOption('daily_site');
  await gm.locator('select[name=site]').selectOption('SFN');
  await gm.locator('input[name=recipients]').fill('site.sfn@rgsksa.example');
  const u1 = gm.url();
  await gm.locator('button:has-text("Add schedule")').click();
  await gm.waitForURL((u) => u.toString() !== u1);
  check(/Schedule added/.test(await flash(gm)), 'new daily schedule for SFN');

  // Power BI feed
  const csv = await gm.evaluate(async (b) => (await fetch(b + '/api/warehouse/metrics_daily?days=7')).text(), B);
  check(/^day,site_code,client,service_line,invoiced/.test(csv) && csv.split('\n').length > 20, 'warehouse CSV for Power BI');
  const anon = await (await b.newContext()).request.get(B + '/api/warehouse/metrics_daily');
  check(anon.status() === 401, 'warehouse refuses anonymous reads');

  // Client: same screen, own company only
  const w = await login('Waleed Al-Shammari');
  await w.goto(B + '/client/command');
  check((await w.locator('[data-site-row]').count()) === 3, 'Aramco executive sees only Aramco sites');
  const ccsv = await w.evaluate(async (b) => (await fetch(b + '/api/warehouse/dim_site')).text(), B);
  check(ccsv.split('\n').length === 4 && !/Sadara/.test(ccsv), 'client export is scoped to its own company');
  await w.screenshot({ path: `${OUT}/command-client.png`, fullPage: true });

  await b.close();
  if (errs.length) { console.log('ERRORS [', errs.join('\n'), ']'); failures++; }
  console.log(failures ? `${failures} failure(s)` : 'ALL PASS');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
