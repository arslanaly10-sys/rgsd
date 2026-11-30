"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { assertCanAct, requireSession } from "@/lib/auth";
import { one, withUser } from "@/lib/db";
import { runReportSchedules } from "@/lib/command";

export async function scheduleAction(fd: FormData) {
  const s = await requireSession();
  assertCanAct(s);
  const base = `${s.isStaff ? "/ops" : "/client"}/command/schedules`;
  const op = String(fd.get("op"));
  let msg = "";
  if (op === "create") {
    const kind = String(fd.get("kind"));
    const cadence = String(fd.get("cadence"));
    const recipients = String(fd.get("recipients") ?? "").split(",").map((x) => x.trim()).filter(Boolean).slice(0, 20);
    if (!["daily_site", "weekly_exec", "board_pack"].includes(kind) || !/^(daily|weekly:[0-6]|monthly:([1-9]|1\d|2[0-8]))$/.test(cadence) || !recipients.length) redirect(`${base}?msg=err:Choose a report, a time and at least one recipient.`);
    await withUser(s, async (db) => {
      const site = fd.get("site") ? await one<{ id: string }>(db, "select id from sites where code = $1", [String(fd.get("site"))]) : null;
      await db.query("insert into report_schedules (org_id, client_company_id, owner_id, kind, site_id, cadence, channel, recipients) values ($1,$2,$3,$4,$5,$6,$7,$8)",
        [s.orgId, s.clientCompanyId, s.id, kind, site?.id ?? null, cadence, fd.get("channel") === "whatsapp" ? "whatsapp" : "email", recipients]);
    });
    msg = "ok:Schedule added.";
  } else {
    const id = String(fd.get("id"));
    const own = await withUser(s, (db) => one<{ id: string; enabled: boolean }>(db, "select id, enabled from report_schedules where id = $1", [id]));
    if (!own) redirect(`${base}?msg=err:Schedule not found.`);
    if (op === "toggle") { await withUser(s, (db) => db.query("update report_schedules set enabled = not enabled where id = $1", [id])); msg = own!.enabled ? "ok:Paused." : "ok:Resumed."; }
    else { const n = await runReportSchedules(id); msg = n ? "ok:Report written and sent to every recipient (see the outbox)." : "err:Nothing was sent."; }
  }
  revalidatePath(base);
  redirect(`${base}?msg=${encodeURIComponent(msg)}`);
}
