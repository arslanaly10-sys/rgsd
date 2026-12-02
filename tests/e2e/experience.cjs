/* Customer experience: contract clauses + answers, asset-owner view (no money), partner portal, control-room screen. */
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const fs = require('fs'); const os = require('os'); const path = require('path');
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
  const karan = sql("select id from projects where ref = 'PRJ-26-004'");
  const moh = await login('Mohammed Al-Dossary');
  await moh.goto(`${B}/client/projects/${karan}?tab=contract`);
  check((await moh.locator('[data-clause]').count()) === 15, 'contract split into 15 clauses');
  await moh.goto(`${B}/client/projects/${karan}?tab=contract&ask=${encodeURIComponent('Who pays for stand-by when the permit is late?')}`);
  const ans = await moh.locator('[data-answer]').textContent();
  check(/Clause 5/.test(ans) && /stand-by/i.test(ans), `answer cites clause 5 (${ans.slice(0, 80)}…)`);
  await moh.goto(`${B}/client/projects/${karan}?tab=contract&q=retention`);
  check((await moh.locator('[data-clause="9"]').count()) === 1, 'search finds the retention clause');

  // Asset owner: Aramco sees Rabigh (run through the contractor) without money
  await moh.goto(B + '/client/owner');
  check((await moh.locator('[data-owner-project="PRJ-26-007"]').count()) === 1, 'Aramco sees the Rabigh project as asset owner');
  const ownerText = await moh.locator('main').textContent();
  check(!/SAR|Invoice|Claim/i.test(ownerText.replace('No claims, invoices or rates are shown in the owner view.', '')), 'owner view shows no money');
  const qdy = await login('Hamad Al-Dosari');
  await qdy.goto(B + '/client/owner');
  check((await qdy.locator('[data-owner-project]').count()) === 0, 'other clients see no owner projects');

  // Partner: examiner sees only shared equipment and uploads a report
  const om = await login('Omar Haddad');
  check((await om.locator('nav a[href="/client/projects"]').count()) === 0, 'partner gets a partner-only menu');
  await om.goto(B + '/client/partner');
  check((await om.locator('[data-partner-item]').count()) === 5 && (await om.locator('[data-partner-item="VDK-0003"]').count()) === 0, 'examiner sees the 5 items shared with it, not others');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'partner-'));
  fs.writeFileSync(path.join(dir, 'report.pdf'), '%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n');
  const row = om.locator('[data-partner-item="MCL-0002"]');
  await row.locator('input[type=file]').setInputFiles(path.join(dir, 'report.pdf'));
  await row.locator('input[name=notes]').fill('Six-monthly thorough examination, no defects');
  const u0 = om.url(); await row.locator('button:has-text("Upload")').click(); await om.waitForURL((u) => u.toString() !== u0);
  check(/Report recorded for MCL-0002/.test(await om.locator('[role=status]').first().textContent()), 'partner uploads a thorough-examination report');
  check(sql("select status || '|' || (thorough_exam_due - current_date) from equipment where tag_no = 'MCL-0002'") === 'in_service|182', 'equipment back in service, next exam in 6 months');
  await om.goto(B + '/client/projects');
  check((await om.locator('a[href^="/client/projects/"]').count()) === 0, 'partner cannot see client projects');
  const oem = await login('Lena Vogt');
  await oem.goto(B + '/client/partner');
  check((await oem.locator('[data-partner-item="VDK-0003"]').count()) === 1 && (await oem.locator('input[type=file]').count()) === 0, 'OEM sees its V-Deck, view only');

  // Control room
  const ops = await login('Imran Qureshi');
  await ops.goto(B + '/screen?site=KRN');
  check((await ops.locator('[data-control-room]').count()) === 1 && /People on site today/.test(await ops.locator('[data-control-room]').textContent()), 'control-room screen for KRN');
  await ops.screenshot({ path: `${OUT}/control-room.png`, fullPage: false });

  await b.close();
  if (errs.length) { console.log('ERRORS [', errs.join('\n'), ']'); failures++; }
  console.log(failures ? `${failures} failure(s)` : 'ALL PASS');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
