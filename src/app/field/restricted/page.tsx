import { RestrictedField } from "@/components/field/restricted";
import { requireSession } from "@/lib/auth";
import { TAG_ROLES } from "@/lib/checklist";
import { rows, withUser } from "@/lib/db";
import { restrictedSites } from "@/lib/edge";

export const metadata = { title: "Restricted-area inspection" };

export default async function Restricted() {
  const s = await requireSession("staff");
  const sites = await withUser(s, async (db) => {
    const list = await restrictedSites(db);
    return Promise.all(list.filter((x) => x.node_id).map(async (x) => ({
      ...x,
      tags: await rows<{ tag_no: string; rfid_epc: string | null; nfc_uid: string | null; location_desc: string | null }>(db,
        "select tag_no, rfid_epc, nfc_uid, location_desc from scaffolds where site_id = $1 and (rfid_epc is not null or nfc_uid is not null) and status <> 'dismantled' order by tag_no limit 12", [x.id]),
    })));
  });
  return <RestrictedField sites={sites} inspector={s.fullName} canFull={(TAG_ROLES.full as readonly string[]).includes(s.role)} />;
}
