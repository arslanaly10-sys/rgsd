/* Clients on a trust ladder, onboarding wizard from a won opportunity, CRM pipeline, ERP/procurement/identity connectors, trust gating. */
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
  const submit = async (p, loc) => { const u0 = p.url(); await loc.click(); await p.waitForURL((u) => u.toString() !== u0, { timeout: 60000 }); await p.waitForLoadState('networkidle'); };

  // 1. Clients on the ladder
  const gm = await login('Fahad Al-Rashid');
  await gm.goto(B + '/ops/clients');
  check(await gm.locator('[data-client*="Aramco"]').textContent().then((t) => /4 · Strategic/.test(t)), 'Aramco is level 4 · Strategic');
  check((await gm.locator('[data-level-count="1"]').textContent()) === '2', 'two clients still at pilot level');
  await gm.locator('[data-client*="Aramco"] a').click();
  await gm.waitForURL(/\/ops\/clients\//);
  check((await gm.locator('[data-ladder="4"]').count()) === 1 && /SAML/.test(await gm.locator('body').textContent()), 'Aramco detail: ladder at 4, SAML SSO');
  check((await gm.locator('[data-history] li').count()) === 4, 'Aramco trust history: four steps over two years');
  await gm.screenshot({ path: `${OUT}/client-trust-detail.png`, fullPage: true });
  // Evidence gate: Qiddiya cannot jump to 3 without DSA and SSO.
  await gm.goto(B + '/ops/clients');
  await gm.locator('[data-client*="Qiddiya"] a').click();
  await gm.waitForURL(/\/ops\/clients\//);
  await gm.locator('select[name=to]').selectOption('3');
  await gm.locator('textarea[name=reason]').fill('Asked for SSO and ERP sync');
  await submit(gm, gm.locator('button:has-text("Change level")'));
  check(/Not ready for level 3:.*Data-sharing agreement.*Single sign-on/.test(await flash(gm)), `level 3 refused without evidence (${(await flash(gm)).slice(0, 90)})`);
  await submit(gm, gm.locator('button:has-text("Record signed DSA")'));
  check(/Data-sharing agreement recorded/.test(await flash(gm)) && (await gm.locator('[data-check=dsa][data-ok=true]').count()) === 1, 'DSA recorded; evidence updates');

  // 2. CRM: pipeline and a won opportunity becomes a client
  const lina = await login('Lina Farouk');
  await lina.goto(B + '/ops/crm');
  check((await lina.locator('[data-opp]').count()) >= 7, 'pipeline board with open opportunities');
  const card = lina.locator('[data-opp="OP-26-004"]');
  await card.locator('select[name=stage]').selectOption('tender');
  await submit(lina, card.locator('button:has-text("Move")'));
  check(/OP-26-004 moved to tender/.test(await flash(lina)) && (await lina.locator('[data-stage=tender] [data-opp="OP-26-004"]').count()) === 1, 'opportunity moved to tender');
  await lina.locator('input[name=account]').fill('Jubail Utilities (prospect, sample)');
  await lina.locator('input[name=title]').fill('Pump house roof waterproofing');
  await lina.locator('input[name=value]').fill('420000');
  await submit(lina, lina.locator('button:has-text("Add")'));
  check(/Opportunity added/.test(await flash(lina)), 'new opportunity added');
  await lina.screenshot({ path: `${OUT}/crm.png`, fullPage: true });

  const ad = await login('Khalid Al-Mutairi');
  await ad.goto(B + '/ops/crm');
  await ad.locator('[data-convert="OP-26-009"]').click();
  await ad.waitForURL(/clients\/new\?opportunity=/);
  check((await ad.locator('input[name=name]').inputValue()) === 'SATORP', 'wizard prefilled from the won opportunity');
  await ad.locator('input[name=cr]').fill('2055000001');
  await ad.locator('input[name=site_code_0]').fill('SAT');
  await ad.locator('input[name=site_name_0]').fill('SATORP Refinery · Jubail');
  await ad.locator('select[name=site_type_0]').selectOption('petrochemical');
  await ad.locator('input[name=site_city_0]').fill('Jubail');
  await ad.locator('select[name=site_zone_0]').selectOption('hazardous');
  await ad.locator('input[name=p_name_0]').fill('Faisal Al-Mutairi');
  await ad.locator('input[name=p_email_0]').fill('faisal.pm@satorp.example');
  await ad.locator('input[name=level][value="1"]').check();
  await submit(ad, ad.locator('button:has-text("Onboard and go live")'));
  check(/SATORP is live at level 1 with 1 site.*Invitations sent to 1/.test(await flash(ad)), `client onboarded (${(await flash(ad)).slice(0, 100)})`);
  check((await ad.locator('[data-ladder="1"]').count()) === 1, 'new client starts on the first rung');

  // 3. Connectors
  await ad.goto(B + '/ops/integrations');
  check((await ad.locator('[data-connector]').count()) >= 10, 'connector catalogue: ERP, procurement, CRM, identity, analytics');
  await submit(ad, ad.locator('[data-connector=ariba] button:has-text("Run sync")'));
  check(/need fixing/.test(await flash(ad)) && /no PO number/.test(await ad.locator('[data-run-log]').textContent()), 'Ariba sync: invoices without a PO are held back with the reason');
  await submit(ad, ad.locator('[data-connector=oracle_fusion] button:has-text("Run sync")'));
  check(/Sync finished: (\d+) of \1 record/.test(await flash(ad)), `Oracle Fusion sync: all accepted (${await flash(ad)})`);
  await submit(ad, ad.locator('[data-connector=salesforce] button:has-text("Connect sandbox")'));
  check(/vault/.test(await flash(ad)), 'Salesforce connected to sandbox; credentials only by vault reference');
  await ad.screenshot({ path: `${OUT}/integrations.png`, fullPage: true });

  // 4. Gating by trust level, client view
  const w = await login('Waleed Al-Shammari');
  await w.goto(B + '/client/trust');
  check((await w.locator('[data-ladder="4"]').count()) === 1 && (await w.locator('a[href="/client/edge"]').count()) >= 1, 'Aramco executive: level 4, field ledger in the menu');
  const mk = await login('Abdulrahman Al-Hindi');
  check((await mk.locator('a[href="/client/edge"]').count()) === 0, 'level-1 client: no field ledger in the menu');
  await mk.goto(B + '/client/edge');
  check(/\/client\/trust\?locked=/.test(mk.url()), 'level-1 client sent to "Our link with RGS" for locked features');
  const wh = await mk.evaluate(async (b) => (await fetch(b + '/api/warehouse/dim_site')).status, B);
  check(wh === 403, 'warehouse feed closed below level 3');
  await mk.goto(B + '/ops/crm');
  check(!/\/ops\/crm/.test(mk.url()), 'clients cannot open the CRM');

  await b.close();
  if (errs.length) { console.log('ERRORS [', errs.join('\n'), ']'); failures++; }
  console.log(failures ? `${failures} failure(s)` : 'ALL PASS');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
