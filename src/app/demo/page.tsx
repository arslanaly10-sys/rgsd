import Link from "next/link";
import { requireSession } from "@/lib/auth";

export const metadata = { title: "Demo script · RGS OneSite" };

type Step = { who: string; path: string; click: string; say: string };
const ACTS: { title: string; minutes: string; steps: Step[] }[] = [
  { title: "1 · The client's portal", minutes: "4 min", steps: [
    { who: "Faris Al-Ghamdi · Al Bargash client PM", path: "/client", click: "Overview: chips, 'You can act on', Awaiting your organisation, What changed since your last visit, Needs attention (evidence links).", say: "Every client sees only their own company. The portal tells them what needs them, and each statement links to the record behind it." },
    { who: "Faris", path: "/client/projects", click: "Open Al Bargash Tower → tabs: Service packages (% of effort), Site areas (layout), Progress photos (before / during / after).", say: "Progress is weighted by value and stage, per service: waterproofing, insulation, scaffolding." },
    { who: "Faris", path: "/client/signoffs", click: "Sign a measurement or variation with a typed signature.", say: "Approvals follow the contract: PM, consultant, procurement above SAR 100,000." },
    { who: "Reem Al-Saleh · client executive (view only)", path: "/client", click: "Same overview: quick actions greyed out, items show 'Not available'.", say: "Roles are enforced on the server, not just hidden in the screen." },
  ] },
  { title: "2 · Everyone has their own AI agent", minutes: "4 min", steps: [
    { who: "Rania Haddad · Senior Estimator", path: "/ops/agent", click: "My agent: WhatsApp / email RFQs triaged into requests and priced draft quotes waiting for approval.", say: "Rania's Tender agent reads incoming RFQs, logs them and prices them from the rate card. Sending to a client always needs a person." },
    { who: "Tariq Mahmood · Commercial / QS", path: "/ops/agent", click: "Claims ready to submit → Approve one.", say: "It finds certified work not yet claimed and prepares the progress claim with retention and advance recovery." },
    { who: "Fahad Al-Rashid · General Manager", path: "/ops/agents/team", click: "Everyone's agents: 41 agents, RGS and clients.", say: "The GM's agent only brings him what needs the GM: portfolio risk, cash, approvals above managers' limits." },
  ] },
  { title: "3 · A request end to end, client ↔ RGS agents", minutes: "3 min", steps: [
    { who: "Mohammed Al-Dossary · Aramco PM", path: "/client/requests", click: "Raise: 'Riser balcony encapsulation, 120 m long, 3 m wide, 40 m high, 26 weeks' at KRN.", say: "The client's request goes straight to RGS's Tender agent." },
    { who: "Rania (estimator)", path: "/ops/requests", click: "Open the request → its quote → Submit.", say: "Above SAR 500,000 the Operations Manager can't approve; it routes to the GM." },
    { who: "Fahad (GM)", path: "/ops/approvals", click: "Approve the quote.", say: "Approval limits by position: PM 100k, Ops 500k, GM above." },
    { who: "Mohammed (Aramco)", path: "/client/journeys", click: "Accept the quote, then show the Request journey.", say: "Every handoff between people and agents, from the first message to acceptance." },
  ] },
  { title: "4 · Site and field", minutes: "2 min", steps: [
    { who: "Mohammad Aslam · Foreman", path: "/field/report", click: "Pick IN-K1, type or speak: 'آج IN-K1 پر 40 meter کلیڈنگ مکمل' → Send.", say: "Crews report in Urdu, Hindi, Arabic, Malayalam, Tagalog or Bengali; it becomes a progress entry." },
    { who: "Imran Qureshi · Operations", path: "/ops/map", click: "Projects map → Makkah / Jeddah / Jubail.", say: "One view of every site across the Kingdom." },
  ] },
  { title: "5 · Aramco restricted site: no cameras", minutes: "4 min", steps: [
    { who: "Arjun Nair · Scaffold inspector (phone)", path: "/field/restricted", click: "Site KRN. Camera-off badge. 'Tags in range' → UHF on KRN-0003. Fail TOE → YELLOW, write the restriction, confirm, Sign.", say: "Cameras are banned here, so tags are read by UHF RFID, NFC tap or a laser scanner. Every read and inspection is signed by the site's edge node and chained." },
    { who: "Nasser Al-Qahtani · HSE", path: "/ops/edge", click: "KRN → Start muster (Gas alarm) → Muster point reads → one person unaccounted → Found → Clear.", say: "BLE badges at the zone gates know who is inside; the muster roll shows who hasn't reached the muster point." },
    { who: "Mohammed Al-Dossary · Aramco PM", path: "/client/edge", click: "Verify every record.", say: "Aramco checks the whole chain itself: change, delete or reorder one record and verification fails." },
  ] },
  { title: "6 · The customer's command centre and trust", minutes: "4 min", steps: [
    { who: "Waleed Al-Shammari · Aramco executive", path: "/client/command", click: "KPIs, cash and programme curves (hover), heatmap → click KRN → its project. Then 'Our link with RGS'.", say: "The customer's own portfolio view. RGS's internal dashboards stay where they are; this is what the customer sees, and nothing here duplicates them." },
    { who: "Fahad (GM)", path: "/ops/clients", click: "Aramco (level 4) → evidence and history. Qiddiya → try level 3 → refused: no DSA, no SSO.", say: "Clients are connected step by step: portal, then shared work, then SSO and ERP, then agent-to-agent. Each step needs evidence." },
    { who: "Khalid Al-Mutairi · Admin", path: "/ops/integrations", click: "SAP Ariba → Run sync → log: invoices without a PO held back with the reason.", say: "Connectors for Ariba, SAP, Oracle, Salesforce, Entra ID and Power BI: real mappings and checks, sandbox transport until credentials are issued." },
  ] },
  { title: "7 · Stage 1: RGS's daily files feed the customer's folder", minutes: "4 min", steps: [
    { who: "Imran Qureshi · Operations", path: "/ops/intake", click: "Download the Timesheet, Materials and Delivery templates, upload them (Read and apply). One bad row is listed with its reason.", say: "No Oracle connection and no group IT approval needed: today's spreadsheets are read as they are, matched to each project by its number, and go straight to the right customer." },
    { who: "Imran", path: "/ops/projects", click: "Karan project → Shared folder → share the signed contract (PDF) and an invoice.", say: "One shared folder per project: contract and T&Cs, daily site records, delivery notes and invoices, sign-offs and handover certificates." },
    { who: "Mohammed Al-Dossary · Aramco PM", path: "/client/projects", click: "Karan project → Shared folder: who is on site today and their hours, materials, deliveries, and the documents. Bell: notified of the new invoice.", say: "Look at clause such and such: it's right there. No back and forth; both sides see the same records." },
  ] },
];

export default async function DemoScript() {
  await requireSession();
  return (
    <main className="mx-auto max-w-4xl px-4 py-8">
      <h1 className="text-3xl font-semibold">Demo script · 30 minutes</h1>
      <p className="mt-2 text-sm text-muted">Sign in as each person from the login page (people are grouped by story; ★ marks where to start). Open the key pages 10 minutes before the meeting so they're warm. All data is sample data; images are RGS photos used as illustrations.</p>
      <ol className="mt-6 grid gap-6">
        {ACTS.map((a) => (
          <li key={a.title} className="rounded-2xl border border-line bg-panel p-5">
            <div className="flex items-baseline justify-between"><h2 className="text-xl font-semibold">{a.title}</h2><span className="text-sm text-muted">{a.minutes}</span></div>
            <ol className="mt-3 grid gap-3">
              {a.steps.map((s, i) => (
                <li key={i} className="grid gap-1 border-t border-line pt-3 text-sm">
                  <div className="flex flex-wrap items-center gap-2"><span className="rounded-md bg-ink px-2 py-0.5 text-xs font-semibold text-white">{s.who}</span><Link href={s.path} className="font-mono text-xs text-brand underline">{s.path}</Link></div>
                  <div><strong>Click:</strong> {s.click}</div>
                  <div className="text-muted"><strong className="text-ink">Say:</strong> “{s.say}”</div>
                </li>
              ))}
            </ol>
          </li>
        ))}
      </ol>
      <p className="mt-6 text-sm text-muted">If asked: the AI runs in demo mode (predictable answers); live Claude switches on with an API key. Agents run daily; use “Run my agent now” for fresh items. Stage 1 review (data model, permission matrix, access tester) is under the admin login, Khalid Al-Mutairi.</p>
    </main>
  );
}
