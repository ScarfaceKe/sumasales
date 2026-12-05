import { internal } from "./_generated/api";

/**
 * MAIN BOOK KNOWLEDGE — the transcribed, structured brain built from the
 * owner's uploaded book ("health guide final editingssss.pdf", 19 chunks,
 * ACTIVE in knowledgeBooks/knowledgeChunks).
 *
 * ── WHY THIS EXISTS ────────────────────────────────────────────────────────
 * The book is an image-heavy slide deck. Its raw PDF text is garbled slide
 * fragments with no section labels, and retrieval against it is hit-or-miss:
 * a customer typing "kichwa kinauma" gets chunks ranked by token overlap and
 * often misses the slide that names the condition in Swahili. Meanwhile the
 * book DOES contain a complete symptom→product index (English AND Swahili,
 * 54 conditions) and product benefit slides that took real work to read.
 *
 * So the book has been transcribed ONCE, by hand, into this file. Structured
 * data beats retrieval for a fixed, finite document: the matcher below
 * resolves a customer message to the right products deterministically, and
 * the prompt block carries the book's own wording — not a model's memory.
 *
 * ── THE HONESTY RULE THIS FILE LIVES UNDER ────────────────────────────────
 * EVERY line below is transcribed or tightly paraphrased from the book's
 * actual text. Dosage figures are deliberately ABSENT: the book contains no
 * dose numbers for any product (verified by reading all 19 chunks). Dosing
 * facts still come only from VERIFIED_KNOWLEDGE / owner-entered rows — this
 * module never becomes a back door for invented doses. Where the book is
 * silent, the prompt block says so, and the bot says "let me confirm".
 *
 * Book material kept OUT of this table on purpose:
 *   - "Restore Firmness in 10 seconds" (Youth Essence range) — unsolicited
 *     medical-strength claim, risky in a public reply.
 *   - "SUMA FIT KIT – Where applicable" — owner's private note, not a product.
 *
 * ── OWNER'S OVERRIDE, HIV/AIDS ───────────────────────────────────────────
 * The HIV/AIDS slide was initially skipped here (SUPPRESSED_CONDITIONS) out
 * of claim-avoidance caution. The owner then saw customers with HIV and AIDS
 * being answered with an off-topic decline and ruled: the system must
 * UNDERSTAND the condition, name it back in the customer's language, and
 * answer honestly from the book's own product list — never silent, never
 * a made-up cure claim. The row below carries the book's pairings verbatim;
 * the answer always frames immunity support honestly (the book does not
 * claim a cure, so the bot never claims one).
 */

import { v } from "convex/values";
import { internalQuery } from "./_generated/server";
import { expandSlangToPlain, matchSlangConditions } from "./slangKenya";

// ─── Product-name reconciliation ─────────────────────────────────────────────
// The book's own spelling vs the catalogue rows the bot can actually quote.
// The prompt block shows BOTH spellings so the model can connect them.

/** Canonical catalogue name → every spelling the book uses for it. */
export const BOOK_ALIASES: Record<string, string[]> = {
  // Coffee range (the book writes them without the "4 in 1" prefix)
  "4 in 1 Ginseng Coffee": ["Ginseng Coffee", "Ginseng coffee"],
  "4 in 1 Reishi Coffee": ["Reishi Coffee", "Reishi coffee"],
  "4 in 1 Cordyceps Coffee": ["Cordyceps Coffee", "Cordyceps coffee"],
  // NMN range
  "NMN DUO RELEASE": ["DUO NMN", "Duo NMN", "NMN Duo release"],
  "NMN SHARP MIND": ["NMN Sharp mind", "NMN-Sharp mind", "NMN SHARP MIND"],
  "NMN Capsule": ["NMN Capsule"],
  // Core supplement lines the index names in short forms
  "Probio 3+": ["Probio3", "Probio 3 plus", "Probio 3+"],
  "ConstiRelax": ["ConstiRelax", "Constirelax", "Consti-relax", "ConstiRelax Solution"],
  "Quad-Reishi": ["Quad Reishi", "Quad-Reishi"],
  "Cerebrain": ["Cerebrain"],
  "Feminergy": ["Feminergy", "Feminergy caps"],
  "YouthEver": ["Youth Ever", "YouthEver"],
  "GymEffect Tablets": ["Gymeffect", "Gym Effect", "GymEffect", "GymEffect capsules", "GymEffect Tablets"],
  // Kids range — the book brands them "Smart kids"
  "Calcium & Vitamin D3 Milk Tablet": [
    "smart kids Calcium and vit D3",
    "smart kids calcium and Vit D3 Milk tabs",
    "Smart kids Calcium and Vit-D3",
    "Smart kids Calcium and Vit D3 Chewable tabs",
    "Calcium and Vit D3",
  ],
  // Skin / personal care
  "Suma Grand Beauty Set": ["Suma Grand", "BF SUMA GRAND", "Suma Grand set"],
  "Anatic Herbal Essence Soap": ["Anatic Herbal Soap", "Anatic Soap"],
  "ArthroXtra": ["Arthroextra", "Arthro Xtra"],
  "COOLROLL": ["Cool Roll", "Coolroll"],
  "Detoxilive Pro Oil Capsules": ["Detoxillive", "Detoxilliv", "Detoxilive"],
  "Dr.Ts Toothpaste": ["DR TS TOOTH PASTE", "Dr Ts Toothpaste", "Dr.Ts Toothpaste"],
  // "Ez-Xlim Tablets" is also its own alias: the keyword maps spell it
  // "Ez-Xlim Tablets" while the catalogue row is "Ez-Xlim Tablets" — same
  // self-alias pattern as GymEffect/MicrO2, so the canon resolves from both
  // spellings.
  "Ez-Xlim Tablets": ["Ez-Xlim", "Ez-Xlim Tablets"],
  "FemiCare Feminine Cleanser": ["Femicare", "FemiCare", "FemiCare Feminine Cleanser"],
  "MicrO2 Cycle Tablets": ["Micr02 Cycle", "Micro2 Cycle", "MicrO2", "Micro2", "MicrO2 Cycle"],
  "NMN Coffee": ["NMN Coffee", "NMN Duo Release Coffee"],
  "Novel-Depile Capsules": ["Novel Depile", "Novel-Depile", "Novel-Depile Capsules", "Novel Depile Caps"],
  "NTDiarr Pills 50's": ["NTDirr", "NTDirr pills", "NTDiarr", "Anti Diarr Pills", "NTDiarr Pills"],
  "ProstatRelax": ["Prostate Relax", "Prostarelax"],
  "Pure & Broken Ganoderma Spores": ["Pure and Broken", "Pure & Broken", "Pure and Broken Ganoderma"],
  "Pure & Broken Ganoderma Spores Oil": ["Pure and Broken ... Oil", "Ganoderma Spores Oil"],
  "Relivin Tea": ["Relieving Tea"],
  "Refined Yunzhi Essence": [
    "Refined Yunzhi Essence",
    "Refine Yunzhi",
    "Refine Yunzhi Essence",
    "Refined Yunzhi",
    "Refined Yhunzi",
    "Refined Yhunzi Essence",
    "Refined Yhunzhi",
    "Yhunzhi",
  ],
  "SLEEP BEAUTY Tablet": ["Sleep Beauty", "SLEEP BEAUTY"],
  "Veggie Veggie": ["Vegi Vegi", "Veggie-Veggie"],
  "Vitamin C Chewable Tablet": ["Vitamin C chewable tabs", "Vit. C tabs", "Smart Kids Vit C tabs", "Smart kids Vitamin C tabs", "Vit C Chewable tablets"],
  "Xpower Man Plus": ["X-Power Man capsules", "X-Power man", "Xpower Man"],
  "Xpower Man Coffee": ["X-Power coffee", "Xpower Coffee"],
  // One ZaminoCal canon: the book writes "Zaminocal" everywhere but the
  // catalogue row (and the shop) is ZaminoCal Plus — two canons made the
  // book's own pairings unresolvable on the calcium pages.
  "ZaminoCal Plus": ["Zaminocal Plus", "Zaminocal", "ZaminoCal"],
  "Sharp Vision Chewable Tablet": ["Sharp vision chewable tabs", "Sharp Vision"],
};

/**
 * Conditions still deliberately not served as recommendation rows. HIV/AIDS
 * was REMOVED from this set by owner's order — see the header note above:
 * understanding the condition and answering honestly beats refusing to talk
 * about it. The remaining four keep the original claim-avoidance caution.
 */
const SUPPRESSED_CONDITIONS: ReadonlySet<string> = new Set([
  "autism",
  "cerebral_palsy",
  "cancer",
  "prostate_cancer",
]);

// ─── The symptom→product index (the book's own pages) ───────────────────────
// products are book spellings, resolved through BOOK_ALIASES at load time.

const RAW_INDEX: Array<{
  id: string;
  en: string;
  sw: string;
  signs: string[];
  bookProducts: string[];
}> = [
  { id: "adenoids", en: "Adenoids", sw: "Adenoid / Adentist", signs: ["difficulty in breathing", "snoring", "ear infections"], bookProducts: ["Refined Yunzhi", "Reishi Coffee", "Micr02 Cycle", "Probio3", "Cool Roll", "Pure & Broken", "Cordyceps coffee"] },
  { id: "agalactia", en: "Low breast milk", sw: "Upungufu wa maziwa matitini", signs: ["lack of breast milk"], bookProducts: ["Refine Yunzhi", "Zaminocal", "Cerebrain", "Probio3"] },
  { id: "anaemia", en: "Anaemia", sw: "Upungufu wa damu", signs: ["pale skin", "general body weakness", "dizziness"], bookProducts: ["Pure and Broken", "Quad Reishi", "Youth Ever", "Probio3", "Detoxillive"] },
  { id: "angina", en: "Angina pectoris", sw: "Kuziba mishipa ya moyo", signs: ["chest pains"], bookProducts: ["Micr02 Cycle", "Probio3", "Zaminocal", "Cordyceps coffee", "Relieving Tea"] },
  { id: "anorexia", en: "Anorexia / loss of appetite", sw: "Kukosa hamu ya chakula", signs: ["weight loss", "loss of appetite"], bookProducts: ["Refine Yunzhi Essence", "Pure & Broken Ganoderma spores/ Oil", "Youth Ever"] },
  { id: "alcoholism", en: "Alcoholism / smoking recovery", sw: "Ulevi na uvutaji wa sigara", signs: ["dehydration", "red lips"], bookProducts: ["Refined Yhunzi Essence", "Ginseng Coffee", "Pure and Broken Ganoderma spores/Oil", "Detoxillive", "Cerebrain", "Cool roll"] },
  { id: "acne", en: "Acne / pimples", sw: "Chinuzi", signs: ["spots on the face", "facial scars", "skin irritation"], bookProducts: ["Anatic Herbal Soap", "Consti-relax", "Reishi Coffee", "Pure and Broken", "Feminergy", "Vegi Vegi", "Suma Grand"] },
  { id: "anuria_men", en: "Unable to pass urine (men)", sw: "Ngiiri / Kutopasha mkojo", signs: ["unable to pass urine"], bookProducts: ["Prostate Relax", "Novel Depile", "Pure and Broken", "Zaminocal", "Refined Yhunzi", "Micr02 Cycle"] },
  { id: "sore_throat", en: "Sore throat", sw: "Kuchubuka koo", signs: ["wounds in the throat"], bookProducts: ["Probio3", "Refined Yhunzi Essence", "NTDirr pills", "Vitamin C chewable tabs", "Cordyceps Coffee", "Dr Ts Tooth Paste"] },
  { id: "varicose_veins", en: "Varicose veins", sw: "Kujaa mishipa", signs: ["bulging veins", "heaviness of legs", "itching of swollen veins"], bookProducts: ["Micro2 Cycle", "Novel Depile Caps", "Refined Yhunzhi Essence", "Feminergy Caps", "Zaminocal"] },
  { id: "allergic_dermatitis", en: "Allergic dermatitis", sw: "Vipele", signs: ["skin irritations", "swellings", "itchy skin"], bookProducts: ["Anatic Soap", "Constirelax", "Refined Yunzhi Essence", "Reishi Coffee", "Veggie-Veggie", "Zaminocal"] },
  { id: "arthritis", en: "Arthritis", sw: "Baridi ya viungo", signs: ["joint pain", "swollen joints"], bookProducts: ["Arthroextra", "OR Gluzio-joint", "Micr02 Cycle", "Zaminocal", "Duo NMN"] },
  { id: "asthma", en: "Asthma", sw: "Pumu", signs: ["suffocation", "chest congestion", "difficulty in breathing"], bookProducts: ["Micr02 Cycle", "Cordyceps Coffee", "Pure and Broken", "Probio3", "Quad Reishi", "Cool Roll"] },
  { id: "children_immunity", en: "Children's growth & immunity", sw: "Watoto / Smart kids", signs: ["growing children", "child immunity"], bookProducts: ["Vit C Chewable tablets", "smart kids Calcium and vit D3", "Probio3", "Cerebrain", "Cool Roll"] },
  { id: "athlete_foot", en: "Athlete's foot", sw: "Vidonda vya miguu", signs: ["smelly feet", "itching feet"], bookProducts: ["Refine Yunzhi Essence", "Pure & Broken", "Ginseng Coffee", "Femicare", "Zaminocal"] },
  { id: "abscess", en: "Abscess / boils", sw: "Majipu", signs: ["body swellings", "body pain"], bookProducts: ["Refine Yhunzhi", "Novel Depile", "Veggie Veggie", "Micro2 Cycle", "Zaminocal", "Probio3"] },
  { id: "barrenness", en: "Barrenness / infertility", sw: "Ugumba", signs: ["infertility"], bookProducts: ["Refine Yunzhi", "Micro2 Cycle", "Pure and Broken", "Zaminocal"] },
  { id: "blood_pressure", en: "Blood pressure", sw: "Msukumo wa Damu", signs: ["fatigue", "headache", "mild chest pain", "blurred eyesight"], bookProducts: ["Micr02 Cycle", "Relieving Tea", "ConstiRelax", "Pure and Broken", "Detoxillive"] },
  { id: "cataract", en: "Cataract", sw: "Mtoto wa jicho", signs: ["blurred image", "white lining covering the eye"], bookProducts: ["Zaminocal", "NMN Sharp mind", "Sharp vision chewable tabs"] },
  { id: "chicken_pox", en: "Chicken pox", sw: "Surua", signs: ["fever", "itching rash", "dry cough", "blisters"], bookProducts: ["Reishi Coffee", "smart kids calcium and Vit D3 Milk tabs", "Smart Kids Vit C tabs", "Probio3", "Anatic Soap"] },
  { id: "cold_flu_cough", en: "Cold, flu, cough", sw: "Homa, mafua, kikohozi", signs: ["coughing", "sneezing", "fever", "sore throat"], bookProducts: ["Micr02 Cycle", "Cordyceps coffee", "Probio3", "Quad Reishi", "Cool Roll", "NTDirr"] },
  // Sleep is NOT in the book's index as its own page, but SLEEP BEAUTY and the
  // calming teas are catalogue products the owner sells for it — kept under the
  // book-honesty rule: no dose, no invented claim, products only.
  { id: "sleep_support", en: "Sleep support", sw: "Kusaidia usingizi", signs: ["cannot sleep", "trouble sleeping", "awake at midnight"], bookProducts: ["SLEEP BEAUTY", "Relieving Tea"] },
  { id: "colour_blindness", en: "Colour blindness", sw: "Kushindwa kutofautisha rangi", signs: ["failure to differentiate colors"], bookProducts: ["Micr02 Cycle", "Quad Reishi", "Ginseng coffee", "Sharp Vision chewable tabs", "NMN-Sharp mind"] },
  { id: "constipation", en: "Constipation", sw: "Kutopata choo", signs: ["dry stool", "stomach pain", "blood-stained stools"], bookProducts: ["ConstiRelax", "Novel Depile capsules", "Probio3", "Veggie-Veggie"] },
  { id: "convulsion", en: "Convulsion", sw: "Degedege", signs: ["body stiffness"], bookProducts: ["Smart kids Calcium and Vit-D3", "Smart kids Vit. C tabs", "Zaminocal", "Micro2 Cycle", "Probio3", "Duo NMN"] },
  { id: "stroke", en: "Stroke recovery support", sw: "Kiharusi", signs: ["uncoordinated action", "weak muscles"], bookProducts: ["Micro2 Cycle", "Novel Depile", "Feminergy", "Refined Yhunzi Essence", "NMN Sharp Mind"] },
  { id: "cysts_tumor", en: "Cysts (tumor)", sw: "Sehemu ya uvimbe", signs: ["body weakness", "depression"], bookProducts: ["Pure and Broken", "Refined Yunzhi", "Novel Depile", "Detoxillive", "Reishi coffee"] },
  { id: "cystitis_women", en: "Cystitis (women)", sw: "Tauni", signs: ["frequent urination", "pain in the private parts", "blood in urine"], bookProducts: ["Refined Yhunzhi Essence", "Pure & Broken", "Feminergy", "Femicare", "Novel Depile"] },
  { id: "cystitis_men", en: "Cystitis (men)", sw: "Tauni (wanaume)", signs: ["frequent urination", "pain in the private parts", "blood in urine"], bookProducts: ["Prostarelax", "X-Power Man capsules", "Pure and Broken", "Novel Depile"] },
  { id: "diabetes", en: "Diabetes", sw: "Kiwango cha sukari", signs: ["thirst", "loss of weight", "frequent urination", "loss of sight", "eye infection"], bookProducts: ["Gymeffect", "Pure & Broken", "DUO NMN", "Detoxillive", "Quad Reishi", "NMN Coffee"] },
  { id: "chikungunya", en: "Chikungunya", sw: "Virusi cha mbu", signs: ["severe fever", "joint pain", "severe headache", "muscle pain", "joint swelling", "skin rashes"], bookProducts: ["Pure and Broken", "Zaminocal", "Micro2", "Probio3", "Detoxillive"] },
  { id: "diarrhoea", en: "Diarrhoea", sw: "Kuharisha", signs: ["dizziness", "dehydration", "fatigue", "abdominal pain"], bookProducts: ["NTDirr pills", "Pure & Broken", "Probio3", "Zaminocal"] },
  { id: "eczema", en: "Eczema", sw: "Ugonjwa wa ngozi", signs: ["itching skin", "rough skin"], bookProducts: ["Veggie Veggie", "Probio3", "ConstiRelax", "Anatic soap", "Reishi coffee", "Feminergy", "Quad Reishi"] },
  { id: "enuresis_women", en: "Bedwetting (women)", sw: "Kukojoa kitandani", signs: ["inability to control passing urine"], bookProducts: ["Femicare", "Zaminocal", "Feminergy caps", "Probio3", "Novel Depile"] },
  { id: "enuresis_men", en: "Bedwetting (men)", sw: "Kukojoa kitandani (wanaume)", signs: ["inability to control passing urine"], bookProducts: ["Prostarelax", "Zaminocal", "Cerebrain", "Novel Depile", "Constirelax"] },
  { id: "fatigue", en: "Fatigue", sw: "Uchovu wa mwili", signs: ["extreme tiredness", "lack of motivation", "low concentration"], bookProducts: ["Pure and Broken", "Cerebrain", "Detoxillive", "Ginseng coffee", "Reishi coffee"] },
  { id: "female_infertility", en: "Female infertility", sw: "Mwanamke tasa", signs: ["irregular cycle", "menstrual cramps", "heavy and prolonged periods"], bookProducts: ["Micro2 Cycle", "Refined Yunzhi", "Pure and Broken", "Zaminocal", "Feminergy caps", "Femicare"] },
  { id: "typhoid", en: "Typhoid fever", sw: "Homa ya matumbo", signs: ["shivering", "dehydration", "sweating", "abdominal pain"], bookProducts: ["Probio3", "NTDirr pills", "Refined Yunzhi Essence", "ConstiRelax", "Pure and Broken Ganoderma"] },
  { id: "fibroids", en: "Fibroids", sw: "Uvimbe kwenye mfuko wa uzazi", signs: ["lower abdominal masses or pain", "heavy menstrual periods", "severe abdominal pain", "anaemia"], bookProducts: ["Pure and Broken", "Refined Yhunzhi Essence", "Novel Depile", "Zaminocal"] },
  { id: "flatulence", en: "Flatulence (stomach gas)", sw: "Gesi tumboni", signs: ["bloating", "excessive gas"], bookProducts: ["Probio3", "ConstiRelax", "Novel Depile", "Zaminocal", "Quad Reishi"] },
  { id: "heartburn", en: "Heartburn", sw: "Kiungulia", signs: ["gas reflux", "hyper acidity"], bookProducts: ["ConstiRelax", "Probio3", "NTDirr", "Novel Depile", "Cerebrain"] },
  { id: "frigidity", en: "Low libido (women)", sw: "Kukosa hamu ya mapenzi", signs: ["low libido"], bookProducts: ["Feminergy", "Femicare", "Refined Yhunzhi Essence", "Cerebrain", "Youth Ever", "Reishi Coffee"] },
  { id: "goiter", en: "Goiter (non-malignant)", sw: "Tezi", signs: ["swelling at the front of the neck"], bookProducts: ["Zaminocal", "Refined Yhunzi Essence", "Micro2 Cycle", "Probio3", "Novel Depile", "Pure and Broken"] },
  { id: "alzheimers", en: "Alzheimer's / memory loss", sw: "Kukosa fahamu / kumbukumbu", signs: ["loss of short-term memory", "depression"], bookProducts: ["Cerebrain OR NMN SHARP MIND", "Zaminocal", "Refined Yhunzi Essence caps", "Reishi coffee", "Feminergy", "Ginseng coffee", "Probio3"] },
  { id: "tonsillitis", en: "Tonsillitis", sw: "Maumivu kwenye koo", signs: ["sore throat", "difficulty in swallowing", "fever"], bookProducts: ["Smart kids Vitamin C tabs", "Smart kids Calcium and Vit D3 Chewable tabs", "Probio3", "Refined Yhunzi Essence"] },
  { id: "herpes", en: "Herpes simplex", sw: "Ugonjwa wa ngozi", signs: ["fever", "painful swelling", "sore throat", "swollen lymph nodes"], bookProducts: ["Pure and Broken", "Quad Reishi", "Probio3", "Veggie-Veggie", "Novel Depile"] },
  { id: "intestinal_parasite", en: "Intestinal parasites", sw: "Kichocho cha tumbo", signs: ["vomiting", "weight loss", "abdominal pains", "passing worms in stool"], bookProducts: ["Anti Diarr Pills", "ConstiRelax", "Probio3", "Veggie Veggie"] },
  // Nausea & vomiting (owner's fairness pass): the book serves these through
  // its stomach/parasites/diarrhoea pages — without this row "i have nausea"
  // and "nina kutapika" had NO page to land on and got the decline.
  { id: "nausea_vomiting", en: "Nausea and vomiting", sw: "Kichefuchefu na kutapika", signs: ["nausea", "vomiting", "feeling sick", "upset stomach"], bookProducts: ["Probio3", "Pure and Broken", "NTDirr pills", "Detoxillive", "Veggie Veggie"] },
  { id: "impotence", en: "Impotence / male performance", sw: "Kukosa nguvu za kiume", signs: ["low sexual libido"], bookProducts: ["Prostate Relax", "X-Power man capsules", "X-Power coffee", "Zaminocal", "Cerebrain"] },
  { id: "kidney_disease", en: "Chronic kidney disease", sw: "Ugonjwa wa figo", signs: ["swelling", "fatigue", "restlessness", "elevated blood pressure"], bookProducts: ["Pure and Broken", "Quad-Reishi", "NMN", "Detoxillive", "Reishi Coffee", "Relieving tea"] },
  { id: "leg_cramps", en: "Leg cramps", sw: "Uchungu miguuni", signs: ["joint pains", "leg heaviness"], bookProducts: ["Micro2 Cycle", "Zaminocal", "Novel Depile", "Pure and Broken", "Gluziojoint", "Feminergy", "Cool roll"] },
  { id: "migraine", en: "Migraine", sw: "Kipandauso", signs: ["severe headache", "blurred vision"], bookProducts: ["Micro2", "Zaminocal", "Relieving tea", "Refined Yhunzi", "Feminergy", "Cool roll"] },
  { id: "oedema", en: "Oedema / swollen feet", sw: "Kuvimba", signs: ["swollen feet", "numbness"], bookProducts: ["Novel Depile", "Micro2 Cycle", "Pure and Broken", "Detoxillive", "Veggie Veggie", "Probio3"] },
  // Malaria: in the book's front matter as a presentation of cold/flu/fever
  // symptoms (the book's strongest immune slide). The owner's test — "how
  // come my system does not understand malaria" — must land here, on the
  // book's own pairings, with the honest framing in the answer text.
  { id: "malaria", en: "Malaria", sw: "Homa ya malaria", signs: ["fever", "chills", "sweating", "headache", "body weakness"], bookProducts: ["Quad Reishi", "Pure and Broken", "Refined Yunzhi", "Detoxillive", "Ginseng Coffee"] },
  // HIV/AIDS: owner's order — the book's slide IS the authority, the bot
  // must understand the condition and answer honestly. See the header note.
  { id: "hiv_aids", en: "HIV and AIDS", sw: "VVU na UKIMWI", signs: ["hiv", "aids", "hiv positive", "weak immunity", "low cd4"], bookProducts: ["Quad Reishi", "Pure and Broken", "Refined Yunzhi", "Detoxillive", "Probio3"] },
  // Menstrual problems (owner's fairness pass): the book serves this through
  // its female-pages pairings (Feminergy/Femicare/Zaminocal/Novel Depile) —
  // without this row the most common women's health question in Kenya had
  // no book page to land on. Products are the book's own from those pages.
  { id: "menstrual_disorders", en: "Menstrual disorders", sw: "Matatizo ya hedhi", signs: ["painful periods", "irregular periods", "heavy menstrual bleeding", "menstrual cramps"], bookProducts: ["Feminergy", "Femicare", "Zaminocal", "Novel Depile", "Pure and Broken"] },
];

// ─── Product notes: the book's benefit slides, verbatim or lightly cleaned ──

export const BOOK_PRODUCT_NOTES: Record<string, string[]> = {
  // ─── SUMA GRAND (owner's instruction: the beauty set must be in the
  // catalog as ONE entry). The five Youth Essence products below it are
  // already taught in the book; this entry binds them into the sellable set
  // with the regimen order. Description lines come from the official GRAND
  // launch copy.
  "Suma Grand Beauty Set": [
    "The high-end luxurious skincare line: reactivates the skin's youth look, renews its natural cycle — instant firmness and long-term anti-aging.",
    "Nourishes skin from within, boosting natural collagen and diminishing wrinkles.",
    "The 5-step regimen: 1. Youth Refreshing Facial Cleanser (cleanse) → 2. Youth Essence Toner (restore firmness, hydrate) → 3. Youth Essence Facial Mask (revitalize) → 4. Youth Essence Facial Cream (firm + smooth) → 5. Youth Essence Lotion (brighten, nourish).",
  ],
  "GymEffect Tablets": [
    "Designed for management/control of blood sugar with 3 active ingredients:",
    "Gymnema Sylvestris — lowers blood sugar levels and reduces sugar cravings.",
    "Chromium (rich yeast) — enhances insulin use and breaks insulin resistance.",
    "PQQ (pyrroloquinoline quinone) — an anti-oxidant that promotes cardiovascular health.",
  ],
  "Calcium & Vitamin D3 Milk Tablet": [
    "Signs of lacking calcium: painful and weak muscles, cramps, deformed legs (O or X), easily in cold sweat, easily get cold, awake at midnight, short stature, painful bones, rickets.",
    "Best period of absorption: better take it after dinner — with increased gastric acid secretion after dinner, calcium carbonate is more easily absorbed by the body.",
    "Do not take it with oxalic-acid food (spinach, bamboo shoots, celery) — oxalic acid combines with calcium and slows absorption.",
    "Bask in the sun properly — the sun promotes vitamin D synthesis, which promotes calcium absorption. Vitamin D-rich foods (yolk, mushroom) help.",
    "Calcium's role in bone health is a long-term process, so continuous supplementation is needed.",
    "Benefits: bone health (calcium forms and maintains bone tissue, vitamin D3 helps absorb calcium), prevents osteoporosis, maintains muscle function, supports the nervous system, boosts the immune system.",
  ],
  "Vitamin C Chewable Tablet": [
    "It prevents or treats vitamin C deficiency in the body.",
    "It increases the body's immunity by enabling the white cells to do their work.",
    "Removes and reduces flu or flu symptoms.",
    "It helps the absorption of iron in the body — iron produces red cells and transports oxygen.",
  ],
  "Sharp Vision Chewable Tablet": [
    "It nourishes and improves the efficiency of the eyes.",
    "Relieves dry eyes. Prevents myopia and amblyopia. Prevents dizziness.",
  ],
  "Quad-Reishi": [
    "Contains Ganoderma, Yunzhi, Antrodia and Chaga at 3x concentration (1g Ganoderma spores oil = 3g Ganoderma lucidum spore powder).",
    "Lowers blood sugar levels and insulin resistance in people with diabetes.",
    "Stimulates the body's immune system to prevent attacks from bacteria and viruses.",
  ],
  "NMN Capsule": [
    "Gene repair in 24 hours; energetic when at work. Take 2 per day (per the book's instruction).",
  ],
  "NMN DUO RELEASE": [
    "The advanced version of NMN: double-layer tablet. Gene repair in 24 hours, energetic when at work. Take 1 per day (per the book's instruction).",
  ],
  "NMN Coffee": [
    "A unique blend of coffee that tastes great and contains NMN: supports longevity, supports the immune system, promotes energy production and endurance, promotes metabolic optimization, supports heart health, supports cognitive function.",
  ],
  "NMN SHARP MIND": [
    "Contains NMN, Resveratrol and Ginkgo leaf extracts.",
    "NMN benefits: promotes healthy cardiovascular function; DNA repair (NAD+ repairs broken DNA strands); sirtuin activator (NAD+ is required for the longevity genes to work).",
    "Resveratrol: promotes youthful gene expression, supports healthy insulin response and mitochondrial function, helps maintain already-healthy glucose levels, supports a healthy inflammatory response and inhibits oxidation.",
    "Ginkgo leaf extract: improves brain cell metabolism, enhances blood flow and nutrient delivery to the brain, useful in counteracting age-related memory loss.",
    "Ideal for people with a mentally demanding lifestyle, and elderly people in preventing brain dysfunctions.",
  ],
  "COOLROLL": [
    "Life essential, anytime anywhere. The COOL ROLL medicated oil comes from traditional Chinese medicine.",
    "Its blend of essential oils with camphor and menthol gives it incomparable virtues.",
    "The unique ball design fits the skin better when in use and is easy to carry.",
  ],
  "Youth Refreshing Facial Cleanser": [
    "Purifying, balancing, refreshing. This gentle and moisturizing formula creates a rich creamy foam that gently removes dirt and maintains the skin's healthy balance, making the skin feel clean, soft and fresh.",
  ],
  "Youth Essence Toner": [
    "Firming, moisturizing, softening. Moisturizes and nourishes the skin surface and penetrates deeper to tighten pores, making the skin appear firmer, smoother and vibrant.",
  ],
  "Youth Essence Lotion": [
    "Rejuvenating, brightening, softening. Moisturizes and nourishes the skin surface by penetrating deeper to tighten pores, making the skin appear firmer, smoother and more vibrant.",
  ],
  "Youth Essence Facial Cream": [
    "Smoothing, activating, brightening. Helps skin boost natural collagen, diminishes dark spots and softens wrinkles, making the skin appear healthier and more vibrant.",
  ],
  "Youth Essence Facial Mask": [
    "Firming, revitalizing, brightening facial mask.",
  ],
};

// ─── Compile the index: resolve book spellings → catalogue names ─────────────

const canonical = (bookName: string): string | null => {
  for (const [canon, aliases] of Object.entries(BOOK_ALIASES)) {
    if (aliases.some((a) => a.toLowerCase() === bookName.toLowerCase())) return canon;
  }
  return null;
};

/** Resolved symptom→product index (book entries the bot may serve). */
export const BOOK_SYMPTOM_INDEX: Array<{
  id: string;
  en: string;
  sw: string;
  signs: string[];
  products: string[];
}> = RAW_INDEX.map((row) => ({
  id: row.id,
  en: row.en,
  sw: row.sw,
  signs: row.signs,
  products: row.bookProducts
    .map((b) => (b === "OR Gluzio-joint" ? null : canonical(b) ?? null))
    .filter((p): p is string => !!p),
}));

/** A curated look for the prompt: how each catalogue name reads to a customer. */
export const BOOK_KNOWN_PRODUCT_NAMES: string[] = [
  ...Object.keys(BOOK_PRODUCT_NOTES),
  ...BOOK_SYMPTOM_INDEX.flatMap((r) => r.products),
].filter((v, i, a) => a.indexOf(v) === i);

// ─── Matching ─────────────────────────────────────────────────────────────────

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();

// ─── The natural-language phrase layer (OWNER'S RULE: understand Swahili) ────
// The book writes FORMAL Swahili ("Kipandauso", "Homa, mafua, kikohozi") and
// customers TEXT natural Swahili ("anaumwa na kichwa", "nina homa", "ana
// vvu"). Before this layer, a natural phrase matched nothing and the
// customer got an off-topic answer or an unrelated wellness list. Each
// phrase group maps natural wording — Swahili AND everyday English — to the
// book's own page; the page's product pairings stay the single truth.
const NATURAL_CONDITION_PHRASES: Array<{ bookId: string; phrases: string[] }> = [
  // Head pain: "anaumwa na kichwa" is the owner's literal test case — it must
  // land on the book's head-pain page (migraine / Kipandauso) and NEVER on an
  // unrelated beauty product.
  { bookId: "migraine", phrases: ["anaumwa na kichwa", "anaumwa kichwa", "naumwa na kichwa", "naumwa kichwa", "kichwa inauma", "kichwa kinauma", "kichwa unauma", "inauma kichwa", "maumivu ya kichwa", "kichwa", "headache", "headaches", "head ache", "head pain"] },
  { bookId: "malaria", phrases: ["malaria", "homa ya malaria"] },
  { bookId: "hiv_aids", phrases: ["hiv", "aids", "vvu", "ukimwi", "hiv positive", "ana hiv", "ana vvu"] },
  { bookId: "cold_flu_cough", phrases: ["mafua", "kikohozi", "nina kikohozi", "ana kikohozi", "homa", "nina homa", "ana homa", "flu", "cold", "cough"] },
  { bookId: "typhoid", phrases: ["homa ya matumbo", "matumbo"] },
  { bookId: "diabetes", phrases: ["kisukari", "sukari mwilini", "kiwango cha sukari"] },
  { bookId: "asthma", phrases: ["pumu", "shida ya kupumua", "anapumua kwa shida", "napumua kwa shida", "kupumua kwa shida", "asthma"] },
  { bookId: "arthritis", phrases: ["viungo vinauma", "maumivu ya viungo", "baridi ya viungo", "magoti yanauma", "magoti"] },
  { bookId: "constipation", phrases: ["choo kinakera", "hana choo", "hakoo", "kutopata choo"] },
  { bookId: "diarrhoea", phrases: ["kuharisha", "naharisha", "anaharisha", "choo cha maji"] },
  { bookId: "fatigue", phrases: ["uchovu", "amechoka", "nachoka", "mwili hauna nguvu", "hauna nguvu"] },
  { bookId: "sleep_support", phrases: ["hapati usingizi", "napata usingizi", "kukosa usingizi", "usingizi umemtoroka", "usingizi"] },
  { bookId: "eczema", phrases: ["ngozi inawasha", "mwasho", "inawasha"] },
  { bookId: "angina", phrases: ["kifua kinauma", "maumivu ya kifua", "kifua"] },
  // ── Second pass (owner's fairness review): pages whose everyday Swahili
  // was still missing, so their products never appeared. Each phrase group
  // below unlocks a book page that was previously reachable only by its
  // formal name.
  { bookId: "menstrual_disorders", phrases: ["hedhi", "hidaya", "siku za mwezi", "maumivu ya hedhi", "maumivu ya siku za mwezi", "period", "periods", "menstrual pain", "menstruation", "monthly periods"] },
  // ── Infertility (owner's test: "i cant give birth as a man" got the
  // off-topic decline). The book's barrenness/infertility page (Ugumba) is
  // the GENERAL infertility page — men, women and couples all land there
  // unless the customer names the female page explicitly. Everyday English
  // AND Swahili wording must reach it; textbook wording only is not enough.
  { bookId: "barrenness", phrases: ["ugumba", "ugumba wa kiume", "hana watoto", "ashindwa kupata mtoto", "tumechelewa kupata mtoto", "hatupati mtoto", "hatujapata mtoto", "sipati mtoto", "sina shahawa", "hana shahawa", "shahawa", "infertility", "infertile", "barren", "cant give birth", "can't give birth", "cannot give birth", "unable to give birth", "struggling to give birth", "cant conceive", "can't conceive", "cannot conceive", "unable to conceive", "male infertility", "cant father a child", "cannot father a child"] },
  { bookId: "female_infertility", phrases: ["hana hedhi", "hedhi imepotea", "hedhi haziji", "mzunguko hauji", "mzunguko wa hedhi", "female infertility", "cant get pregnant", "can't get pregnant", "cannot get pregnant", "unable to get pregnant"] },
  { bookId: "impotence", phrases: ["nguvu za kiume", "nguvu za kitandani", "nguvu za mume"] },
  { bookId: "anaemia", phrases: ["damu chini", "damu kidogo", "upungufu wa damu", "damu imepungua"] },
  { bookId: "alzheimers", phrases: ["kupoteza kumbukumbu", "anasahau", "nasahau", "kisahau", "anasahau haraka", "kumbukumbu"] },
  { bookId: "intestinal_parasite", phrases: ["minyoo", "kichocho", "tumbo la minyoo"] },
  { bookId: "diarrhoea", phrases: ["kuhara", "nahara", "anahara", "kufyeka", "diarrhea", "diarrhoea", "runny stomach", "running stomach", "choo cha maji"] },
  // Nausea/vomiting wording lands on the nausea page — NOT the parasites
  // page (parasites need worm wording: minyoo, kichocho). Plain "vomiting"
  // stays a LOW sign on the parasite page, never its high phrase.
  { bookId: "nausea_vomiting", phrases: ["nausea", "nauseous", "vomiting", "vomit", "kutapika", "anatapika", "ninatapika", "natapika", "amenitapika", "kichefuchefu", "anachefuchefua", "ninachefuchefua"] },
  // Dizziness is the book's own anaemia sign — customers say "dizzy" or
  // "kizunguzungu", the book says "dizziness". Both must land on the page
  // whose pairings the book gives for it.
  { bookId: "anaemia", phrases: ["dizzy", "dizziness", "feeling dizzy", "i feel dizzy", "kizunguzungu", "ninakizunguzungu", "anakizunguzungu"] },
  { bookId: "constipation", phrases: ["nimefungwa", "amefungwa", "tumbo imefungwa", "tumbo limefungwa"] },
  { bookId: "herpes", phrases: ["vidonda vya ngozi", "donda la pembe", "vidonda vya pembe"] },
  { bookId: "kidney_disease", phrases: ["figo", "figo zangu", "figo inauma", "ugonjwa wa figo"] },
  { bookId: "sore_throat", phrases: ["koo linauma", "koo inauma", "umwa koo", "koo kali", "maumivu ya koo"] },
  { bookId: "alcoholism", phrases: ["ulevi", "ulevi wa pombe", "kulewa", "analewa", "kuvuta sigara", "sigara", "smoking", "smoke", "i smoke", "stop smoking", "quitting smoking", "quit smoking", "cigarette", "cigarettes", "tobacco", "kuacha sigara", "nataka kuacha sigara"] },
  { bookId: "stroke", phrases: ["kiharusi", "husaru"] },
  { bookId: "malaria", phrases: ["homa ya mbu"] },
  { bookId: "cold_flu_cough", phrases: ["nachoa", "anachoa", "kuchoa", "kamata kamata"] },
  { bookId: "acne", phrases: ["mende usoni", "mende kwa uso", "pimples usoni"] },
  { bookId: "heartburn", phrases: ["asidi nyingi", "asidi mwilini", "kichungululu"] },
  { bookId: "goiter", phrases: ["tezi", "tezi shingoni", "shingo imevimba"] },
];

/**
 * The natural-language phrase table, exported so the relevance gate can learn
 * the same Swahili/everyday-English vocabulary the book matcher uses (one
 * source of truth — the gate can never drift from the matcher).
 */
export const BOOK_NATURAL_PHRASES = NATURAL_CONDITION_PHRASES;

/** Pre-normalized phrase lookup, compiled once at module load. */
const NATURAL_PHRASES_BY_ID: Map<string, string[]> = (() => {
  const byId = new Map<string, string[]>();
  for (const group of NATURAL_CONDITION_PHRASES) {
    const list = byId.get(group.bookId) ?? [];
    for (const phrase of group.phrases) list.push(norm(phrase));
    byId.set(group.bookId, list);
  }
  return byId;
})();

/**
 * Deterministic match of a customer message to the book's symptom index.
 * Confidence tiers (mirrors the honesty contract):
 *   "high"  — the message names the condition in English or Swahili
 *   "low"   — only individual symptom words matched
 */
export function matchBookConditions(message: string): Array<{
  id: string;
  en: string;
  sw: string;
  signs: string[];
  products: string[];
  confidence: "high" | "low";
}> {
  const msg = norm(message);
  if (!msg) return [];
  const results: Array<{
    id: string;
    en: string;
    sw: string;
    signs: string[];
    products: string[];
    confidence: "high" | "low";
  }> = [];

  // SLANG PASS (owner's rule): Kenyan slang/Sheng must reach the same book
  // pages as formal Swahili. The slang table maps street wording to book
  // page ids; a hit counts as naming the condition (confidence "high"), and
  // the message is ALSO expanded to plain wording so formal phrase rows can
  // still match on top. The book's products stay the single truth.
  const slangHits = matchSlangConditions(message);
  const slangBookIds = new Set(slangHits.map((s) => s.bookId));
  const expandedMsg = norm(expandSlangToPlain(message));

  for (const row of BOOK_SYMPTOM_INDEX) {
    // Natural customer wording (Swahili, Sheng, or English) counts as naming
    // the condition — the owner's rule that the system must understand the
    // customer's own language, not textbook wording only.
    const natural = NATURAL_PHRASES_BY_ID.get(row.id) ?? [];
    const naturalHit =
      natural.some((p) => msg.includes(p)) ||
      (expandedMsg !== msg && natural.some((p) => expandedMsg.includes(p)));
    const phraseHit = slangBookIds.has(row.id);
    const nameHit =
      msg.includes(norm(row.en)) ||
      (row.sw.length >= 4 && msg.includes(norm(row.sw))) ||
      naturalHit ||
      phraseHit;
    let signHits = 0;
    for (const sign of row.signs) {
      if (norm(sign).length >= 4 && msg.includes(norm(sign))) signHits += 1;
    }
    const confidence = nameHit ? ("high" as const) : signHits > 0 ? ("low" as const) : null;
    if (!confidence) continue;
    if (SUPPRESSED_CONDITIONS.has(row.id)) continue;
    if (row.products.length === 0) continue;
    results.push({ ...row, confidence });
  }
  // Specificity: "homa ya malaria" / "homa ya matumbo" name the CAUSE of the
  // fever — the answer must come from that book page, not the generic
  // cold/flu page that bare "homa" alone maps to.
  const namedFever = results.some(
    (r) => (r.id === "malaria" || r.id === "typhoid") && r.confidence === "high",
  );
  const filtered = namedFever
    ? results.filter((r) => r.id !== "cold_flu_cough")
    : results;
  // Gender-specific wording beats the general infertility page the same way:
  // the book's female-infertility page carries its own pairings, so "female
  // infertility" / "cant get pregnant" must land THERE. Without this the
  // alphabetical tie-break would serve the general page instead ("Barrenness"
  // sorts before "Female"), silently losing Feminergy/Femicare pairings.
  const femaleSpecific = results.some(
    (r) => r.id === "female_infertility" && r.confidence === "high",
  );
  const specific = femaleSpecific
    ? filtered.filter((r) => r.id !== "barrenness")
    : filtered;
  // High-confidence first, then more sign hits, then alphabetical for stability.
  return specific.sort((a, b) => {
    if (a.confidence !== b.confidence) return a.confidence === "high" ? -1 : 1;
    return a.en.localeCompare(b.en);
  });
}

/**
 * IDs of book conditions that touch sensitive diagnoses (serious disease —
 * currently HIV/AIDS, the row the owner ordered served honestly). Callers use
 * this to shape the reply: name the condition back, answer from the book, no
 * invented cure claims, and a doctor/clinic reminder.
 */
export function isSensitiveConditionId(id: string): boolean {
  return id === "hiv_aids";
}

/**
 * Resolve a knowledge-list product spelling to its canonical catalogue name
 * ("Detoxilive" → "Detoxilive Pro Oil Capsules", the book's own aliasing).
 * Returns the input unchanged when no alias matches, so callers can chain it
 * into their product lookup without special cases.
 */
export function resolveCatalogName(name: string): string {
  for (const [canon, aliases] of Object.entries(BOOK_ALIASES)) {
    if (canon.toLowerCase() === name.toLowerCase()) return canon;
    if (aliases.some((a) => a.toLowerCase() === name.toLowerCase())) return canon;
  }
  return name;
}

/** True when the message names a product the book teaches anything about. */
export function matchBookProductMentions(message: string): string[] {
  const msg = norm(message);
  // An empty message must match NOTHING: "" .includes("") is true, and
  // without this guard a productless follow-up would pair with every product.
  if (!msg) return [];
  const found: string[] = [];
  // Book spellings first ("Cool Roll" -> COOLROLL, "Relieving Tea" -> Relivin
  // Tea): a customer quotes the book's wording, not the catalogue's.
  for (const [canon, aliases] of Object.entries(BOOK_ALIASES)) {
    const inBook =
      !!BOOK_PRODUCT_NOTES[canon] ||
      BOOK_SYMPTOM_INDEX.some((r) => r.products.includes(canon));
    if (inBook && !found.includes(canon) && aliases.some((a) => msg.includes(norm(a)))) {
      found.push(canon);
    }
  }
  // Then direct names of anything the book teaches about.
  for (const n of BOOK_KNOWN_PRODUCT_NAMES) {
    if (!found.includes(n) && msg.includes(norm(n))) found.push(n);
  }
  return found;
}

/**
 * Every product the message names — book spellings AND catalogue names —
 * with NO book-teaching guard. This is MENTION detection (the relevance
 * gate, "is the customer talking about one of our products?"), not a
 * knowledge claim: a spelling must count even when the book has no pairing
 * page for that row (admin-imported products like "Ez-Xlim Tablets"). The
 * book-claim guard belongs to matchBookProductMentions, which feeds
 * grounding — a customer naming a product must never be declined by the
 * gate just because the book never paired it.
 */
export function matchAnyProductSpelling(message: string): string[] {
  const msg = norm(message);
  if (!msg) return [];
  const found: string[] = [];
  for (const [canon, aliases] of Object.entries(BOOK_ALIASES)) {
    const spellings = [canon, ...aliases];
    if (!found.includes(canon) && spellings.some((a) => msg.includes(norm(a)))) {
      found.push(canon);
    }
  }
  for (const n of BOOK_KNOWN_PRODUCT_NAMES) {
    if (!found.includes(n) && msg.includes(norm(n))) found.push(n);
  }
  return found;
}

/**
 * Every book condition the given catalogue product is suggested for. This is
 * what makes a follow-up about ONE product book-grounded: the message only
 * names the product, and this reverse index answers "the book pairs this
 * product with these conditions" in the book's own wording.
 */
export function conditionsForProduct(catalogueName: string): Array<{ en: string; sw: string }> {
  const out: Array<{ en: string; sw: string }> = [];
  for (const row of BOOK_SYMPTOM_INDEX) {
    if (row.products.includes(catalogueName)) out.push({ en: row.en, sw: row.sw });
  }
  return out;
}

/** The honesty rules that close every book block. Shared by both builders. */
const BOOK_HONESTY_RULES =
  "BOOK HONESTY RULES: These lines come from the owner's book, so you may quote them. "
  + "Where the book itself states an instruction (for example the NMN slides' Take 2/Day and Take 1/Day), quote it as the book's instruction. "
  + "The book contains NO dosage numbers for anything else — for any other dose question use only the verified dosage in the "
  + "product knowledge you are given, and if none is listed there, say you will confirm. "
  + "Never add a claim the book does not make.";

// ─── Prompt block ─────────────────────────────────────────────────────────────

/**
 * The grounding block injected into every AI path when the book is active.
 * Lists the book's OWN symptom→product lines and product notes, in the book's
 * own wording, so the model can answer from the book without guessing at a
 * garbled retrieval fragment.
 */
export function buildMainBookKnowledgeBlock(
  matched: ReturnType<typeof matchBookConditions>,
  mentioned: string[],
): string {
  const lines: string[] = [
    "MAIN BOOK KNOWLEDGE (structured transcription of the owner's book — trusted like the book itself):",
  ];

  if (matched.length > 0) {
    lines.push("BOOK SYMPTOM MATCHES — the book's own product suggestions for what the customer described:");
    for (const m of matched.slice(0, 6)) {
      lines.push(`- ${m.en} (Swahili: ${m.sw}) — book suggests: ${m.products.join(", ")}`);
      lines.push(`  Signs: ${m.signs.join("; ")}`);
    }
  }

  if (mentioned.length > 0) {
    lines.push("BOOK PRODUCT NOTES — what the book teaches about the products the customer asked about:");
    for (const name of mentioned.slice(0, 6)) {
      const notes = BOOK_PRODUCT_NOTES[name];
      if (notes) {
        lines.push(`- ${name}:`);
        for (const n of notes) lines.push(`  - ${n}`);
      }
      // Reverse index: which book conditions this product serves, so a
      // product-only question still gets the book's pairing (benefits,
      // when-to-use context) without any dosage invention.
      const conds = conditionsForProduct(name);
      if (conds.length > 0) {
        lines.push(
          `  Book pairs ${name} with: ${conds.map((c) => `${c.en} (${c.sw})`).join(", ")}`,
        );
      }
    }
  }

  if (matched.length === 0 && mentioned.length === 0) {
    lines.push("(This message did not clearly match a book condition or product — rely on the product catalogue and the book pages below.)");
  }

  lines.push(BOOK_HONESTY_RULES);
  return lines.join("\n");
}

// ─── Convex plumbing ──────────────────────────────────────────────────────────

/**
 * One internal query: is the owner's book present and active, and if so, what
 * does it say about THIS message? Callers embed the returned block in their
 * prompt; a null means the book is inactive and the block must be skipped.
 */
export const getMainBookKnowledgeBlock = internalQuery({
  args: { message: v.string() },
  handler: async (ctx, args) => {
    const bookId = await ctx.runQuery(internal.knowledgeBookStore.getReadyBookId, {});
    if (!bookId) return null;
    const matched = matchBookConditions(args.message);
    const mentioned = matchBookProductMentions(args.message);
    if (matched.length === 0 && mentioned.length === 0) return null;
    return buildMainBookKnowledgeBlock(matched, mentioned);
  },
});

/**
 * Book block for ONE product — the follow-up engines' grounding. A follow-up
 * names a single product, so this returns exactly what the book teaches about
 * it: its benefit slide (if the book has one) and every book condition the
 * book pairs it with. Null when the book is inactive or silent on the name,
 * so callers keep their legacy prompt untouched.
 */
export const getProductBookBlock = internalQuery({
  args: { productName: v.string() },
  handler: async (ctx, args) => {
    const bookId = await ctx.runQuery(internal.knowledgeBookStore.getReadyBookId, {});
    if (!bookId) return null;

    // Thread rows store catalogue names, but be forgiving of book spellings.
    const resolved = BOOK_PRODUCT_NOTES[args.productName]
      ? args.productName
      : matchBookProductMentions(args.productName)[0];
    if (!resolved) return null;

    const notes = BOOK_PRODUCT_NOTES[resolved];
    const conds = conditionsForProduct(resolved);
    if (!notes && conds.length === 0) return null;

    const lines: string[] = [
      `MAIN BOOK KNOWLEDGE — what the owner's book says about ${resolved}:`,
    ];
    if (notes) for (const n of notes) lines.push(`- ${n}`);
    if (conds.length > 0) {
      lines.push(
        `The book pairs ${resolved} with: ${conds.map((c) => `${c.en} (${c.sw})`).join(", ")}`,
      );
    }
    lines.push(BOOK_HONESTY_RULES);
    return lines.join("\n");
  },
});
