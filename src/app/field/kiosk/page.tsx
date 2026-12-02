import Link from "next/link";
import { requireSession } from "@/lib/auth";
import { kioskView, kioskWorkerId } from "@/lib/kiosk";
import { acknowledgeAction, badgeSignInAction, kioskDoneAction, setPinAction } from "@/lib/actions/kiosk";

export const dynamic = "force-dynamic";
export const metadata = { title: "Worker kiosk" };

const field = "w-full rounded-xl border border-line bg-panel px-3 py-3 text-lg";
const big = "w-full rounded-xl py-3 font-semibold";

export default async function Kiosk({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const s = await requireSession("staff");
  const { msg } = await searchParams;
  const wid = await kioskWorkerId(s);
  const v = wid ? await kioskView(s, wid) : null;
  const flash = msg && <p role="status" data-flash={msg.startsWith("ok:") ? "ok" : "err"} className={`rounded-xl p-3 text-sm ${msg.startsWith("ok:") ? "bg-tag-green-bg" : "bg-tag-red-bg"}`}>{msg.slice(3)}</p>;
  return (
    <div className="grid gap-4 p-4" dir="ltr" lang="en">
      <header className="rounded-2xl bg-ink p-4 text-white">
        <Link href="/field" className="text-xs text-white/60">← Field</Link>
        <h1 className="mt-2 text-xl font-semibold">Worker kiosk <span lang="ar" dir="rtl" className="text-white/70">· كشك العمال</span></h1>
        <p className="text-xs text-white/60">Shared site device, signed in by {s.fullName}. Tap your RGS badge, enter your PIN, check your hours.</p>
      </header>
      {flash}
      {v ? (
        <section className="grid gap-3" data-kiosk-worker={v.worker.employee_no}>
          <div className="rounded-2xl border border-line bg-panel p-4">
            <p className="text-lg font-semibold">{v.worker.full_name} {v.worker.full_name_ar && <span lang="ar" dir="rtl" className="text-muted">· {v.worker.full_name_ar}</span>}</p>
            <p className="font-mono text-xs text-muted">{v.worker.employee_no} · {v.worker.badge_uid} · {v.worker.trade.replaceAll("_", " ")}</p>
            <ul className="mt-2 flex flex-wrap gap-1.5 text-xs">{v.cards.map((c) => {
              const d = c.expires_on ? Math.round((Date.parse(c.expires_on) - Date.now()) / 864e5) : null;
              return <li key={c.kind} className={`rounded-full px-2 py-0.5 ${d != null && d < 0 ? "bg-tag-red-bg" : d != null && d < 30 ? "bg-tag-yellow-bg" : "bg-tag-green-bg"}`}>{c.kind.replaceAll("_", " ")}{d != null && ` · ${d < 0 ? "expired" : `${d} d`}`}</li>;
            })}</ul>
          </div>
          <h2 className="eyebrow">My hours · last 7 days</h2>
          {!v.days.length && <p className="text-sm text-muted">No hours booked for you this week.</p>}
          {v.days.map((d) => (
            <div key={`${d.project_id}${d.day}`} className="rounded-2xl border border-line bg-panel p-4" data-kiosk-day={d.day}>
              <div className="flex items-center justify-between"><span className="font-mono text-sm">{d.day} · {d.project}</span><span className="text-2xl font-semibold tabular-nums">{Number(d.hours)} h</span></div>
              <p className="text-xs text-muted">{d.gate != null ? `Gate shows ${Number(d.gate)} h · ` : ""}diary {d.diary ?? "not started"}</p>
              {d.response ? <p className={`mt-2 text-sm font-semibold ${d.response === "agree" ? "text-tag-green" : "text-tag-red"}`}>{d.response === "agree" ? "✓ You agreed" : `You queried: ${d.note}`}</p> : null}
              {d.diary !== "approved" && (
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <form action={acknowledgeAction}><input type="hidden" name="project" value={d.project_id} /><input type="hidden" name="day" value={d.day} /><input type="hidden" name="response" value="agree" /><button className={`${big} bg-brand text-white`} data-agree={d.day}>Correct · صحيح</button></form>
                  <details><summary className={`${big} cursor-pointer list-none border border-line text-center`}>Wrong · خطأ</summary>
                    <form action={acknowledgeAction} className="mt-2 grid gap-2"><input type="hidden" name="project" value={d.project_id} /><input type="hidden" name="day" value={d.day} /><input type="hidden" name="response" value="query" />
                      <input name="note" required minLength={3} placeholder="e.g. I worked 11 hours" aria-label="What is wrong" className={field} data-query-note={d.day} /><button className={`${big} bg-ink text-white`} data-query={d.day}>Send to supervisor</button></form>
                  </details>
                </div>
              )}
            </div>
          ))}
          <form action={kioskDoneAction}><button className={`${big} bg-ink text-white`} data-kiosk-done>Done · تم</button></form>
          <p className="text-center text-xs text-muted">You are signed out automatically after 3 minutes.</p>
        </section>
      ) : (
        <>
          <form action={badgeSignInAction} className="grid gap-3 rounded-2xl border border-line bg-panel p-4">
            <label className="grid gap-1 text-sm">Badge <span className="text-xs text-muted">Tap on the reader, or type the number on the back</span>
              <input name="badge" required autoFocus autoComplete="off" className={`${field} font-mono`} placeholder="BDG-1009" /></label>
            <label className="grid gap-1 text-sm">PIN<input name="pin" type="password" inputMode="numeric" pattern="\d{4,6}" required autoComplete="off" className={`${field} tracking-[0.5em]`} /></label>
            <button className={`${big} bg-brand text-white`}>Sign in · دخول</button>
          </form>
          <details className="rounded-2xl border border-line bg-panel p-4">
            <summary className="cursor-pointer text-sm font-semibold">Supervisor: set or reset a worker&apos;s PIN</summary>
            <form action={setPinAction} className="mt-3 grid gap-2">
              <p className="text-xs text-muted">The worker must be present and choose the PIN. 4–6 digits, no repeats or runs. Resetting clears a lock.</p>
              <input name="badge" required placeholder="Badge" aria-label="Badge" className={`${field} font-mono`} />
              <input name="pin" type="password" inputMode="numeric" required placeholder="New PIN" aria-label="New PIN" className={field} />
              <button className={`${big} border border-line`}>Set PIN</button>
            </form>
          </details>
        </>
      )}
    </div>
  );
}
