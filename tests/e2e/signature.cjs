/* Signature modules: CUI risk map, turnaround war room, material tracking with signed delivery, gate competency check, handover dossier. */
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const B = process.env.BASE_URL || 'http://localhost:3100';
const OUT = process.env.OUT || 'test-results';
let failures = 0;
const check = (ok, label) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}`); if (!ok) failures++; };
const sql = (q) => execFileSync('psql', [process.env.DATABASE_URL, '-Atc', q]).toString().trim();

(async () => {
  const b = await chromium.launch();
  const errs = [];
  async function login(who) {
    const p = await (await b.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();
    p.on('pageerror', (e) => errs.push(`${who} ${e.message}`));
    p.on('response', (r) => { if (r.status() >= 500) errs.push(`${who} ${r.status()} ${r.url()}`); });
    await p.goto(B + '/login'); await p.locator('button', { hasText: who }).first().click(); await p.waitForLoadState('networkidle');
    return p;
  }
  const submit = async (p, loc) => { const u0 = p.url(); await loc.click(); await p.waitForURL((u) => u.toString() !== u0, { timeout: 60000 }); await p.waitForLoadState('networkidle'); };
  const ops = await login('Imran Qureshi');

  await ops.goto(B + '/ops/cui');
  check((await ops.locator('[data-sensor]').count()) === 20, '20 CUI sensors under insulation');
  check((await ops.locator('[data-cui=high]').count()) === 1 && (await ops.locator('[data-cui=watch]').count()) >= 1, 'one wet spot flagged high, others on watch');
  await ops.screenshot({ path: `${OUT}/cui.png`, fullPage: true });

  await ops.goto(B + '/ops/warroom?site=SDR');
  check((await ops.locator('[data-warroom]').count()) === 1 && (await ops.locator('[data-unit]').count()) >= 1, 'Sadara turnaround war room by unit');
  await ops.screenshot({ path: `${OUT}/warroom.png`, fullPage: true });

  await ops.goto(B + '/ops/shipments');
  check((await ops.locator('[data-shipment]').count()) === 10, 'ten shipments from Oracle PO to site');
  const row = ops.locator('[data-shipment="SH-26-0402"]');
  await row.locator('input[name=name]').fill('Mohammad Aslam');
  await row.locator('select[name=via]').selectOption('nfc_badge');
  await submit(ops, row.locator('button'));
  check(sql("select stage || '|' || signed_via || '|' || signed_by_name from material_shipments where ref = 'SH-26-0402'") === 'delivered|nfc_badge|Mohammad Aslam', 'delivery signed on site with a badge tap');

  const moh = await login('Mohammed Al-Dossary');
  await moh.goto(B + '/client/shipments');
  const mine = await moh.locator('[data-shipment]').count();
  check(mine === 3 && (await moh.locator('form').filter({ has: moh.locator('input[name=ref]') }).count()) === 0, `Aramco tracks its own ${mine} shipments, read-only`);
  await moh.goto(B + '/client/cui');
  check((await moh.locator('[data-sensor]').count()) > 0 && !(await moh.locator('[data-sensor]').allTextContents()).join(' ').includes('CUI-SDR'), 'Aramco sees only its own CUI sensors');

  // Gate: worker without BOSIET denied offshore; worker with all certificates allowed
  await ops.goto(B + '/ops/gate?site=KRN');
  await ops.locator('input[name=badge]').fill('BDG-2008');
  await submit(ops, ops.locator('[data-gate-form] button'));
  check((await ops.locator('[data-gate-result=denied]').count()) === 1 && /BOSIET/.test(await ops.locator('[data-gate-result]').textContent()), 'Naveen Kumar denied offshore: no BOSIET');
  await ops.locator('input[name=badge]').fill('BDG-2007');
  await submit(ops, ops.locator('[data-gate-form] button'));
  check((await ops.locator('[data-gate-result=allowed]').count()) === 1, 'Ramon Cruz allowed: certificates valid');
  await ops.locator('input[name=badge]').fill('NO-SUCH-BADGE');
  await submit(ops, ops.locator('[data-gate-form] button'));
  check(/not registered/.test(await ops.locator('[data-gate-result]').textContent()), 'unknown badge denied');
  await ops.screenshot({ path: `${OUT}/gate.png`, fullPage: false });

  const karan = sql("select id from projects where ref = 'PRJ-26-004'");
  await moh.goto(`${B}/dossier/${karan}`);
  const dz = await moh.locator('[data-dossier]').textContent();
  check(/Scope and final quantities/.test(dz) && /Daily site diaries/.test(dz) && /Documents/.test(dz), 'one-click handover dossier for the client');
  await moh.screenshot({ path: `${OUT}/dossier.png`, fullPage: true });

  await b.close();
  if (errs.length) { console.log('ERRORS [', errs.join('\n'), ']'); failures++; }
  console.log(failures ? `${failures} failure(s)` : 'ALL PASS');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
