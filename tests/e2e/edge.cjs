/* Aramco restricted-area flow: camera-free RFID/NFC inspection, signed edge ledger, muster, client verification, physical edge sync. */
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const B = process.env.BASE_URL || 'http://localhost:3100';
const OUT = process.env.OUT || 'test-results';
let failures = 0;
const check = (ok, label) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}`); if (!ok) failures++; };

(async () => {
  const b = await chromium.launch();
  const errs = [];
  async function login(who, viewport = { width: 1440, height: 1000 }) {
    const ctx = await b.newContext({ viewport });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errs.push(`${who} ${e.message}`));
    p.on('response', (r) => { if (r.status() >= 500) errs.push(`${who} ${r.status()} ${r.url()}`); });
    await p.goto(B + '/login');
    await p.locator('button', { hasText: who }).first().click();
    await p.waitForLoadState('networkidle');
    return p;
  }
  const flash = async (p) => ((await p.locator('[role=status]').first().textContent().catch(() => '')) || '').trim();
  const act = async (p, loc) => { const u0 = p.url(); await loc.click(); await p.waitForURL((u) => u.toString() !== u0, { timeout: 60000 }); };

  // 1. Inspector on a phone in a restricted area: camera blocked, tags read by UHF RFID / NFC.
  const insp = await login('Arjun Nair', { width: 400, height: 860 });
  const res = await insp.goto(B + '/field/restricted');
  check(/camera=\(\)/.test(res.headers()['permissions-policy'] || ''), 'browser camera blocked by Permissions-Policy on restricted screens');
  check((await insp.locator('[data-camera-off]').count()) === 1 && (await insp.locator('input[type=file]').count()) === 0, 'camera-off mode: no photo inputs at all');
  await insp.locator('#site').selectOption({ label: 'KRN · Karan 52/60 Auxiliary Platforms' });
  // Unknown tag typed by hand: refused but still logged.
  await insp.locator('[role=tab]', { hasText: 'Type tag no.' }).click();
  await insp.locator('input[name=tagRead]').fill('KRN-9999');
  await insp.locator('button:has-text("Read")').click();
  const unknown = insp.locator('[role=alert]', { hasText: 'not registered' });
  await unknown.waitFor();
  check(/not registered on this site.*logged \(#\d+\)/.test(await unknown.textContent()), 'unknown tag refused, and the read is still on the ledger');
  // UHF read of a real scaffold via the reader simulator.
  await insp.locator('li', { hasText: 'KRN-0003' }).locator('[data-sim=uhf]').click();
  await insp.locator('[data-inspect="KRN-0003"]').waitFor();
  check(/EPC 30340/.test(await insp.locator('[data-inspect]').textContent()), 'UHF RFID read resolves the EPC to KRN-0003');
  await insp.locator('[data-item=TOE]').click();
  check((await insp.locator('[data-suggested]').textContent()) === 'yellow', 'missing toe boards → checklist suggests YELLOW');
  await insp.locator('textarea[aria-label=Restriction]').fill('No work or storage near open edges; barricade below');
  await insp.locator('input[name=confirm]').check();
  await insp.locator('button:has-text("Sign and tag YELLOW")').click();
  await insp.locator('[data-receipts] li', { hasText: 'KRN-0003 tagged YELLOW' }).waitFor({ timeout: 60000 });
  check(true, 'inspection signed on the edge and receipted (#seq + hash)');
  await insp.screenshot({ path: `${OUT}/restricted-field.png`, fullPage: true });
  // NFC path too.
  await insp.locator('li', { hasText: 'KRN-0001' }).locator('[data-sim=nfc]').click();
  await insp.locator('[data-inspect="KRN-0001"]').waitFor();
  check(/NFC 04:/.test(await insp.locator('[data-inspect]').textContent()), 'NFC tap resolves the UID to KRN-0001');
  await insp.locator('button:has-text("Cancel")').click();

  // 2. The inspection is a real inspection everywhere else.
  const ops = await login('Imran Qureshi');
  await ops.goto(B + '/ops/scaffolds/KRN-0003').catch(() => {});
  const scBody = await ops.locator('body').textContent();
  check(/yellow|Yellow|YELLOW/.test(scBody) && /barricade below/.test(scBody), 'KRN-0003 is now yellow with the restriction, on the scaffold record');

  // 3. Ledger page: verify every record, then run a muster drill.
  await ops.goto(B + '/ops/edge');
  check((await ops.locator('[data-node]').count()) === 3, 'three restricted-site edge nodes (KRN, SFN, RTM)');
  await act(ops, ops.locator('[data-node=KRN] button:has-text("Verify every record")'));
  check(/all \d+ records verified/.test(await flash(ops)), `KRN ledger verifies (${(await flash(ops)).slice(0, 70)})`);
  check((await ops.locator('[data-ledger-row=inspection]').count()) >= 1, 'the signed inspection is on the KRN ledger');
  const nasser = await login('Nasser Al-Qahtani');
  await nasser.goto(B + '/ops/edge');
  const inZone = Number(await nasser.locator('[data-node=KRN] [data-in-zone]').textContent());
  check(inZone >= 3, `BLE gates show ${inZone} people inside the KRN zone`);
  await nasser.locator('[data-node=KRN] select[name=reason]').selectOption('Gas alarm');
  await act(nasser, nasser.locator('[data-node=KRN] button:has-text("Start muster")'));
  check((await nasser.locator('[data-node=KRN] [data-muster]').count()) === 1, 'muster started (gas alarm)');
  await act(nasser, nasser.locator('[data-node=KRN] button:has-text("Muster point reads")'));
  check((await nasser.locator('[data-node=KRN] [data-unaccounted]').count()) === 1, 'muster point hears every badge but one: one person unaccounted for');
  await nasser.screenshot({ path: `${OUT}/muster.png`, fullPage: false });
  await act(nasser, nasser.locator('[data-node=KRN] [data-unaccounted] button:has-text("Found")'));
  check(/Everyone accounted for/.test(await nasser.locator('[data-node=KRN] [data-muster]').textContent()), 'head count closes the gap: everyone accounted for');
  await act(nasser, nasser.locator('[data-node=KRN] button:has-text("Clear muster")'));
  check((await nasser.locator('[data-node=KRN] [data-muster]').count()) === 0, 'muster cleared');
  const clientView = await login('Mohammed Al-Dossary');
  await clientView.goto(B + '/client/edge');
  check((await clientView.locator('[data-node]').count()) === 3 && (await clientView.locator('button:has-text("Start muster")').count()) === 0, 'Aramco sees its three sites, read-only');
  await act(clientView, clientView.locator('[data-node=KRN] button:has-text("Verify every record")'));
  check(/all \d+ records verified/.test(await flash(clientView)), 'Aramco re-verifies the chain itself');
  await clientView.screenshot({ path: `${OUT}/client-ledger.png`, fullPage: true });
  const sadara = await login('Marco Rossi');
  await sadara.goto(B + '/client/edge');
  check((await sadara.locator('[data-node]').count()) === 0, 'Sadara sees none of Aramco\'s ledgers');

  // 4. Physical edge node (Python) pairs, works offline, syncs; a forged record is refused.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'edge-'));
  const pub = execFileSync('python3', ['-m', 'edge', 'keygen', path.join(dir, 'node_key.pem')], { cwd: 'services/edge' }).toString().trim();
  const node = execFileSync('npx', ['tsx', 'scripts/edge-register.ts', 'SFN', 'SFN-EDGE-02', pub]).toString().trim();
  const epc = execFileSync('psql', [process.env.DATABASE_URL, '-Atc', "select rfid_epc from scaffolds sc join sites si on si.id = sc.site_id where si.code = 'SFN' and sc.status = 'green' order by tag_no limit 1"]).toString().trim();
  const r = JSON.parse(execFileSync('python3', ['tests/e2e/edge-sync.py', B, dir, node, epc]).toString());
  check(r.first.accepted === 3 && r.first.outcomes.every((o) => o.outcome === 'ok') && r.backlog === 0 && r.verify === null, `Python edge synced 3 records, all processed (${JSON.stringify(r.first.outcomes)})`);
  check(r.again.accepted === 0, 'second push is a no-op');
  const insp2 = execFileSync('psql', [process.env.DATABASE_URL, '-Atc', `select count(*) from field_events where edge_node_id = '${node}' and kind = 'inspection' and inspection_id is not null`]).toString().trim();
  check(insp2 === '1', 'the edge inspection became a real OneSite inspection');
  const t = JSON.parse(execFileSync('python3', ['tests/e2e/edge-sync.py', B, dir, node, epc, 'tamper']).toString());
  check(t.status === 409 && /invalid signature/.test(t.error), `forged record refused (${t.error})`);

  await b.close();
  if (errs.length) { console.log('ERRORS [', errs.join('\n'), ']'); failures++; }
  console.log(failures ? `${failures} failure(s)` : 'ALL PASS');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
