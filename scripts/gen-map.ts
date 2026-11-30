/* Builds src/lib/map-data.json: Saudi Arabia and its neighbours from Natural Earth (world-atlas, 1:50m), projected once. */
import { writeFileSync, readFileSync } from "node:fs";
import { geoMercator, geoPath, geoGraticule } from "d3-geo";
import { feature } from "topojson-client";

const topo = JSON.parse(readFileSync("node_modules/world-atlas/countries-50m.json", "utf8"));
const all = (feature(topo, topo.objects.countries) as unknown as { features: { id: string; properties: { name: string } }[] }).features;
const W = 1000, H = 760;
// Frame: Red Sea to the Gulf of Oman, Jordan to Yemen.
const frame = { type: "MultiPoint", coordinates: [[33.6, 15.6], [57.2, 15.6], [57.2, 32.6], [33.6, 32.6]] };
const proj = geoMercator().fitExtent([[0, 0], [W, H]], frame as never);
const path = geoPath(proj);
const NAMES: Record<string, [string, string]> = { "682": ["Saudi Arabia", "المملكة العربية السعودية"], "887": ["Yemen", "اليمن"], "512": ["Oman", "عُمان"], "784": ["UAE", "الإمارات"], "634": ["Qatar", "قطر"], "048": ["Bahrain", "البحرين"], "414": ["Kuwait", "الكويت"], "368": ["Iraq", "العراق"], "400": ["Jordan", "الأردن"], "818": ["Egypt", "مصر"], "729": ["Sudan", "السودان"], "232": ["Eritrea", "إريتريا"], "376": ["", ""], "275": ["", ""], "364": ["Iran", "إيران"], "760": ["Syria", "سوريا"], "231": ["Ethiopia", "إثيوبيا"], "262": ["Djibouti", "جيبوتي"], "422": ["", ""] };
const countries = all.filter((f) => NAMES[f.id] !== undefined).map((f) => {
  const c = path.centroid(f as never);
  return { id: f.id, en: NAMES[f.id][0], ar: NAMES[f.id][1], d: path(f as never)!.replace(/(\d+\.\d{1})\d+/g, "$1"), cx: Math.round(c[0]), cy: Math.round(c[1]) };
});
const grat = path(geoGraticule().step([5, 5]).extent([[30, 10], [60, 36]])() as never)!.replace(/(\d+\.\d{1})\d+/g, "$1");
writeFileSync("src/lib/map-data.json", JSON.stringify({ W, H, scale: proj.scale(), translate: proj.translate(), countries, graticule: grat }));
console.log(countries.length, "countries", Math.round(JSON.stringify(countries).length / 1024), "KB");
