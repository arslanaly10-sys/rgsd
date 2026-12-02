import Link from "next/link";
import { Card, Mono, Pill } from "@/components/ui";
import type { Session } from "@/lib/auth";
import { CAUSES, diaryView, SECTIONS } from "@/lib/diary";
import { buildDiaryAction, delayAction, resolveLineAction, reviewDiaryAction, submitDiaryAction } from "@/lib/actions/diary";
import type { Loc } from "@/lib/format";

const tx = (l: Loc, en: string, ar: string) => (l === "ar" ? ar : en);
const field = "rounded-lg border border-line bg-panel px-2 py-1.5 text-sm";
const STATUS: Record<string, { en: string; ar: string; tone: "neutral" | "brand" | "green" | "red" }> = {
  draft: { en: "Draft", ar: "مسودة", tone: "neutral" }, submitted: { en: "Waiting for client", ar: "بانتظار العميل", tone: "brand" },
  approved: { en: "Approved by both", ar: "معتمدة من الطرفين", tone: "green" }, disputed: { en: "Disputed", ar: "معترض عليها", tone: "red" },
};
const SRC: Record<string, string> = { excel: "Excel", paper: "Paper", gate: "Gate", oracle: "Oracle", field: "Field", ocr: "OCR", manual: "Manual" };
const num = (v: string | null) => (v == null ? "" : String(Number(v)));
const ksaToday = () => new Date(Date.now() + 3 * 36e5).toISOString().slice(0, 10);

export async function ProjectDiaryTab({ s, projectId, back, day, l }: { s: Session; projectId: string; back: string; day?: string; l: Loc }) {
  const v = await diaryView(s, projectId, day);
  const d = v.diary;
  const staff = s.isStaff;
  const canReview = !staff && d?.status === "submitted" && ["client_admin", "client_user", "client_consultant", "client_hse"].includes(s.role);
  const here = (x: string) => `${back}&day=${x}`;
  const thisBack = d ? here(d.day) : back;
  return (
    <div className="grid gap-4 lg:grid-cols-[14rem_1fr]" data-diary>
      <Card title={tx(l, "Days", "الأيام")}>
        <ul className="grid gap-1 text-sm">
          {v.days.map((x) => (
            <li key={x.id}><Link href={here(x.day)} aria-current={d?.day === x.day ? "page" : undefined} data-day={x.day}
              className={`flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 ${d?.day === x.day ? "bg-brand-50 font-semibold" : "hover:bg-canvas"}`}>
              <span>{x.day.slice(5)}</span>
              <span className="flex items-center gap-1">{x.mismatch > 0 && staff && <span title="Timesheet vs gate mismatch" className="text-[10px] font-bold text-tag-yellow">⚠{x.mismatch}</span>}<Pill tone={STATUS[x.status].tone}>{x.disputed ? `${x.disputed} ✕` : tx(l, STATUS[x.status].en, STATUS[x.status].ar).split(" ")[0]}</Pill></span>
            </Link></li>
          ))}
          {!v.days.length && <li className="text-muted">{tx(l, "No diaries yet.", "لا توجد يوميات بعد.")}</li>}
        </ul>
        {staff && (
          <form action={buildDiaryAction} className="mt-3 grid gap-1.5">
            <input type="hidden" name="project" value={projectId} /><input type="hidden" name="back" value={back} />
            <input type="date" name="day" defaultValue={ksaToday()} aria-label="Day" className={field} />
            <button className="rounded-lg bg-ink px-3 py-1.5 text-sm font-semibold text-white">Build from today&apos;s records</button>
          </form>
        )}
      </Card>

      {d ? (
        <div className="grid gap-4">
          <Card title={`${tx(l, "Site diary", "يومية الموقع")} · ${d.day}`} action={<Pill tone={STATUS[d.status].tone}>{tx(l, STATUS[d.status].en, STATUS[d.status].ar)}</Pill>}>
            <div className="grid gap-1 text-sm" data-diary-status={d.status}>
              {d.weather && <p><span className="text-muted">{tx(l, "Weather", "الطقس")}:</span> {d.weather}</p>}
              {d.summary && <p>{d.summary}</p>}
              <p className="text-xs text-muted">
                {d.rgs_signed_name ? <>RGS: <b className="text-ink">{d.rgs_signed_name}</b> · {new Date(d.rgs_signed_at!).toLocaleString("en-GB", { timeZone: "Asia/Riyadh", dateStyle: "medium", timeStyle: "short" })}</> : tx(l, "Not yet signed by RGS", "لم توقعها RGS بعد")}
                {d.client_signed_name && <> · {tx(l, "Client", "العميل")}: <b className="text-ink">{d.client_signed_name}</b>{d.client_signed_at ? ` · ${new Date(d.client_signed_at).toLocaleString("en-GB", { timeZone: "Asia/Riyadh", dateStyle: "medium", timeStyle: "short" })}` : ""}</>}
              </p>
              {d.client_comment && <p className="rounded-lg bg-canvas p-2 text-sm">“{d.client_comment}”</p>}
            </div>
          </Card>

          <form action={canReview ? reviewDiaryAction : undefined} className="grid gap-4">
            {canReview && <><input type="hidden" name="diary" value={d.id} /><input type="hidden" name="back" value={thisBack} /></>}
            {SECTIONS.map(([key, en, ar]) => {
              const lines = v.lines.filter((x) => x.section === key);
              if (!lines.length && key !== "delays") return null;
              const total = key === "manpower" ? lines.reduce((a, x) => a + Number(x.hours ?? 0), 0) : null;
              return (
                <Card key={key} title={`${tx(l, en, ar)} · ${lines.length}${total != null ? ` · ${total} h` : ""}`}>
                  <ul className="grid gap-1.5 text-sm" data-section={key}>
                    {lines.map((x) => {
                      const mismatch = x.gate_hours != null && x.hours != null && Math.abs(Number(x.hours) - Number(x.gate_hours)) > v.tolerance;
                      return (
                        <li key={x.id} className={`rounded-lg px-2 py-1.5 ${x.status === "disputed" ? "bg-tag-red-bg" : x.status === "resolved" ? "bg-tag-yellow-bg" : ""}`} data-line={x.status}>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="min-w-0 flex-1">{x.cause && <Pill tone="yellow">{tx(l, CAUSES[x.cause as keyof typeof CAUSES][0], CAUSES[x.cause as keyof typeof CAUSES][1])}</Pill>} {x.text}</span>
                            {x.hours != null && <span className="tabular-nums" dir="ltr">{num(x.hours)} h</span>}
                            {x.gate_hours != null && <span className={`text-xs tabular-nums ${mismatch ? "font-bold text-tag-red" : "text-muted"}`} dir="ltr" title="Hours seen at the gate" data-gate={mismatch ? "mismatch" : "ok"}>gate {num(x.gate_hours)} h</span>}
                            {x.qty != null && <span className="tabular-nums" dir="ltr">{num(x.qty)} {x.uom}</span>}
                            {x.source && <span className="text-[10px] uppercase text-muted">{SRC[x.source] ?? x.source}</span>}
                            {key === "manpower" && x.ref && v.acks[x.ref] && (
                              <span className={`text-xs ${v.acks[x.ref].response === "agree" ? "text-tag-green" : "font-semibold text-tag-red"}`} data-worker-ack={v.acks[x.ref].response} title={v.acks[x.ref].note ?? undefined}>
                                {v.acks[x.ref].response === "agree" ? tx(l, "worker agreed", "وافق العامل") : `${tx(l, "worker queried", "استفسار العامل")}: ${v.acks[x.ref].note ?? ""}`}
                              </span>
                            )}
                            {x.status === "approved" && <span className="text-xs text-tag-green">✓</span>}
                            {canReview && (
                              <label className="flex items-center gap-1 text-xs"><input type="checkbox" name={`flag_${x.id}`} value="1" data-dispute-flag={x.ref ?? x.text} /> {tx(l, "Dispute", "اعتراض")}</label>
                            )}
                          </div>
                          {canReview && <input name={`dispute_${x.id}`} placeholder={tx(l, "Reason if disputed, e.g. left site at 14:00", "سبب الاعتراض")} aria-label="Dispute reason" className={`${field} mt-1 w-full text-xs`} data-dispute-reason={x.ref ?? x.text} />}
                          {x.dispute_reason && <p className="mt-1 text-xs"><b>{tx(l, "Client", "العميل")}:</b> {x.dispute_reason}</p>}
                          {x.resolution && <p className="mt-0.5 text-xs"><b>RGS:</b> {x.resolution}</p>}
                        </li>
                      );
                    })}
                    {!lines.length && <li className="text-muted">{tx(l, "None recorded.", "لا يوجد.")}</li>}
                  </ul>
                </Card>
              );
            })}
            {canReview && (
              <Card title={tx(l, "Approve and sign", "الاعتماد والتوقيع")}>
                <div className="grid gap-2 md:grid-cols-[1fr_1fr_auto]">
                  <input name="name" required placeholder={tx(l, "Your full name", "اسمك الكامل")} defaultValue={s.fullName} aria-label="Signature name" className={field} />
                  <input name="comment" placeholder={tx(l, "Comment (optional)", "ملاحظة")} aria-label="Comment" className={field} />
                  <button className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white" data-sign-diary>{tx(l, "Sign", "توقيع")}</button>
                </div>
                <p className="mt-2 text-xs text-muted">{tx(l, "Unticked lines are approved. Ticked lines are disputed with your reason and go back to RGS today.", "البنود غير المحددة معتمدة، والمحددة يُعترض عليها.")}</p>
              </Card>
            )}
          </form>

          {staff && d.status === "draft" && (
            <div className="grid gap-4 xl:grid-cols-2">
              <Card title="Add a delay or stand-by">
                <form action={delayAction} className="grid gap-2">
                  <input type="hidden" name="diary" value={d.id} /><input type="hidden" name="back" value={thisBack} />
                  <select name="cause" aria-label="Cause" className={field}>{Object.entries(CAUSES).map(([k, c]) => <option key={k} value={k}>{c[0]}</option>)}</select>
                  <input name="text" required placeholder="What happened, e.g. hot-work permit issued at 10:40 instead of 07:00" aria-label="Delay" className={field} />
                  <input name="hours" type="number" step="0.5" min="0" placeholder="Hours lost" aria-label="Hours lost" className={field} />
                  <button className="justify-self-start rounded-lg border border-line px-3 py-1.5 text-sm font-semibold">Add delay</button>
                </form>
              </Card>
              <Card title="Sign and send to the client">
                <form action={submitDiaryAction} className="grid gap-2">
                  <input type="hidden" name="diary" value={d.id} /><input type="hidden" name="back" value={thisBack} />
                  <input name="weather" placeholder="Weather, e.g. 34 °C, wind 18 kn" aria-label="Weather" className={field} />
                  <textarea name="summary" rows={2} placeholder="Summary of the day" aria-label="Summary" className={field} />
                  <input name="name" required defaultValue={s.fullName} aria-label="Signature name" className={field} />
                  <button className="justify-self-start rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white" data-submit-diary>Sign and send</button>
                </form>
              </Card>
            </div>
          )}

          {staff && v.lines.some((x) => x.status === "disputed") && (
            <Card title="Settle disputed lines">
              <div className="grid gap-3">
                {v.lines.filter((x) => x.status === "disputed").map((x) => (
                  <form key={x.id} action={resolveLineAction} className="grid gap-2 rounded-lg border border-line p-2 md:grid-cols-[1fr_7rem_auto]" data-resolve={x.ref ?? x.text}>
                    <input type="hidden" name="line" value={x.id} /><input type="hidden" name="back" value={thisBack} />
                    <div className="md:col-span-3 text-sm"><b>{x.text}</b>{x.hours != null && <> · {num(x.hours)} h</>} <span className="text-tag-red">· {x.dispute_reason}</span></div>
                    <input name="resolution" required placeholder="How it was settled, e.g. agreed 8 h per gate log" aria-label="Resolution" className={field} />
                    {x.hours != null ? <input name="hours" type="number" step="0.5" min="0" placeholder="New hours" aria-label="Corrected hours" className={field} /> : <span />}
                    <button className="rounded-lg bg-ink px-3 py-1.5 text-sm font-semibold text-white">Settle</button>
                  </form>
                ))}
              </div>
            </Card>
          )}
        </div>
      ) : (
        <Card><p className="text-sm text-muted">{staff ? "Build the first diary from today's records." : tx(l, "RGS has not submitted a diary yet.", "لم ترسل RGS يومية بعد.")}</p></Card>
      )}
    </div>
  );
}
