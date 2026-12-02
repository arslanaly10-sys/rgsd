/* All RGS lines: fireproofing package, access equipment checks (mast climbers, hoists, cradles, V-Deck, shoring), live rental meter. */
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
  const flash = async (p) => ((await p.locator('[role=status]').first().textContent().catch(() => '')) || '').trim();
  const submit = async (p, loc) => { const u0 = p.url(); await loc.click(); await p.waitForURL((u) => u.toString() !== u0, { timeout: 60000 }); await p.waitForLoadState('networkidle'); };

  const insp = await login('Arjun Nair');
  await insp.goto(B + '/ops/equipment');
  check((await insp.locator('[data-equipment]').count()) === 8, 'eight items: mast climbers, hoist, cradles, V-Deck, shoring');
  check(/overdue/.test(await insp.locator('[data-equipment="MCL-0002"]').textContent()), 'overdue thorough examination flagged on MCL-0002');
  await insp.screenshot({ path: `${OUT}/equipment.png`, fullPage: true });
  // Thorough examination passes: back in service, next due in 6 months
  await insp.goto(B + '/ops/equipment/MCL-0002');
  check((await insp.locator('[data-equipment-status=out_of_service]').count()) === 1, 'MCL-0002 is out of service');
  await insp.locator('[data-check-form] select[name=kind]').selectOption('thorough_examination');
  await submit(insp, insp.locator('[data-check-form] button'));
  check(/Thorough examination .* recorded: pass/.test(await flash(insp)) && (await insp.locator('[data-equipment-status=in_service]').count()) === 1, 'thorough examination passed: back in service');
  check(Number(sql("select thorough_exam_due - (now() at time zone 'Asia/Riyadh')::date from equipment where tag_no = 'MCL-0002'")) === 182, 'next thorough examination due in 6 months');
  // A failed daily check takes the hoist out of service; a reason is required
  await insp.goto(B + '/ops/equipment/HST-0006');
  await insp.locator('select[name=item_LIMITS]').selectOption('fail');
  await submit(insp, insp.locator('[data-check-form] button'));
  check(/Describe the failure/.test(await flash(insp)), 'a failed check needs a description');
  await insp.locator('select[name=item_LIMITS]').selectOption('fail');
  await insp.locator('[data-check-form] textarea[name=notes]').fill('Upper limit switch did not stop the car; hoist locked off, technician called');
  await insp.locator('select[name=reader]').selectOption('nfc');
  await submit(insp, insp.locator('[data-check-form] button'));
  check(sql("select status from equipment where tag_no = 'HST-0006'") === 'out_of_service', 'failed daily check: hoist out of service');
  check(sql("select reader from equipment_checks c join equipment e on e.id = c.equipment_id where e.tag_no = 'HST-0006' order by checked_at desc limit 1") === 'nfc', 'how the hoist was identified (NFC) is recorded');
  // Shoring pour sign-off
  await insp.goto(B + '/ops/equipment/SHR-0007');
  await insp.locator('[data-check-form] select[name=kind]').selectOption('pour_signoff');
  await submit(insp, insp.locator('[data-check-form] button'));
  check(/Pre-pour sign-off recorded: pass/.test(await flash(insp)), 'shoring pre-pour sign-off');

  // Fireproofing as a service line
  const rbg = sql("select id from projects where ref = 'PRJ-26-007'");
  await insp.goto(`${B}/ops/projects/${rbg}?tab=packages`);
  check(/Fireproofing/.test(await insp.locator('main').textContent()), 'Rabigh project shows its fireproofing package');
  await insp.goto(`${B}/ops/projects/${rbg}?tab=areas`);
  check(/FP-S1/.test(await insp.locator('main').textContent()), 'fireproofing areas (furnace support steel) listed');

  // Client: equipment (read-only) and rental meter
  const qdy = await login('Hamad Al-Dosari');
  await qdy.goto(B + '/client/equipment');
  check((await qdy.locator('[data-equipment]').count()) === 3 && (await qdy.locator('[data-check-form]').count()) === 0, 'Qiddiya sees only its 3 items, read-only');
  const moh = await login('Mohammed Al-Dossary');
  await moh.goto(B + '/client/rental');
  const lines = await moh.locator('[data-hire=on_hire]').count();
  check(lines >= 1, `Aramco rental meter: ${lines} line(s) on hire with running cost`);
  if (lines) {
    await submit(moh, moh.locator('[data-hire=on_hire] button:has-text("Request off-hire")').first());
    check(/Off-hire requested/.test(await flash(moh)) && (await moh.locator('[data-hire=off_hire_requested]').count()) >= 1, 'customer requests off-hire');
  }
  await moh.screenshot({ path: `${OUT}/rental.png`, fullPage: true });
  const reem = await login('Reem Al-Saleh');
  await reem.goto(B + '/client/rental');
  check((await reem.locator('button:has-text("Request off-hire")').count()) === 0, 'view-only executive cannot request off-hire');

  await b.close();
  if (errs.length) { console.log('ERRORS [', errs.join('\n'), ']'); failures++; }
  console.log(failures ? `${failures} failure(s)` : 'ALL PASS');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
