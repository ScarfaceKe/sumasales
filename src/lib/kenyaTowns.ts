/**
 * KENYA LOCATIONS — the single source of truth for the Ad Manager's
 * "Where should your ad show?" dropdown.
 *
 * The owner's rule: the distributor must never TYPE a location (a typed
 * "mombasa" or "kitengela " geocodes badly and targets the wrong people).
 * The dropdown knows every major Kenyan town — all 47 county headquarters
 * plus the major commercial towns — so one tap picks a real, geocodable
 * place, and the server then runs the ad in a small radius around it.
 *
 * The last group keeps the regional capitals the old dropdown offered, so
 * cross-border distributors don't lose their targets.
 *
 * Pinned by src/__tests__/kenyaTowns.test.ts (every county HQ present,
 * alphabetical, no duplicates).
 */

/** Kenya's five major cities — always at the top of the list. */
export const KENYA_CITIES = [
  "Nairobi",
  "Mombasa",
  "Kisumu",
  "Nakuru",
  "Eldoret",
];

/** Every Kenyan county headquarters, plus the major commercial towns. */
export const KENYA_TOWNS = [
  "Athi River",
  "Bomet",
  "Bondo",
  "Bungoma",
  "Busia",
  "Chuka",
  "Eldama Ravine",
  "Embu",
  "Garissa",
  "Gatundu",
  "Hola",
  "Homa Bay",
  "Isinya",
  "Isiolo",
  "Iten",
  "Juja",
  "Kabarnet",
  "Kajiado",
  "Kakamega",
  "Kakuma",
  "Kapenguria",
  "Kapsabet",
  "Karatina",
  "Kenol",
  "Kericho",
  "Keroka",
  "Kerugoya",
  "Kiambu",
  "Kibwezi",
  "Kikuyu",
  "Kilgoris",
  "Kilifi",
  "Kisii",
  "Kitale",
  "Kitengela",
  "Kitui",
  "Kwale",
  "Lamu",
  "Limuru",
  "Lodwar",
  "Machakos",
  "Makindu",
  "Malindi",
  "Mandera",
  "Maralal",
  "Mariakani",
  "Marsabit",
  "Maua",
  "Meru",
  "Migori",
  "Mlolongo",
  "Molo",
  "Moyale",
  "Mtwapa",
  "Mumias",
  "Murang'a",
  "Mwingi",
  "Naivasha",
  "Nanyuki",
  "Narok",
  "Ngong",
  "Nyahururu",
  "Nyamira",
  "Nyeri",
  "Ol Kalou",
  "Ongata Rongai",
  "Ruiru",
  "Sagana",
  "Siaya",
  "Sotik",
  "Taveta",
  "Thika",
  "Ukunda",
  "Vihiga",
  "Voi",
  "Wajir",
  "Watamu",
  "Webuye",
  "Wote",
  "Wundanyi",
];

/**
 * Regional capitals the original dropdown offered — kept for cross-border
 * distributors. Curated order: closest market first (Kampala), not
 * alphabetical.
 */
export const REGIONAL_CITIES = ["Kampala", "Dar es Salaam", "Lagos", "Accra"];

export type AdLocationGroup = { label: string; towns: string[] };

/** Dropdown groups, in display order. */
export const AD_LOCATION_GROUPS: AdLocationGroup[] = [
  { label: "Major cities", towns: KENYA_CITIES },
  { label: "Towns & county headquarters (Kenya)", towns: KENYA_TOWNS },
  { label: "East Africa & beyond", towns: REGIONAL_CITIES },
];

/** Flat list of every selectable place. */
export const AD_LOCATIONS: string[] = AD_LOCATION_GROUPS.flatMap((g) => g.towns);
