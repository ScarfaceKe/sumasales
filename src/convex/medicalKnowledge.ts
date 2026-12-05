/**
 * COMPREHENSIVE MEDICAL KNOWLEDGE BASE
 * 
 * This module maps medical/scientific conditions to BF Suma products.
 * The AI uses this to understand complex medical terminology and recommend
 * the most appropriate supplements from the full 45+ product catalog.
 * 
 * Medical terminology is organized by body system for clinical accuracy.
 */

export const MEDICAL_CONDITIONS: Record<string, {
  products: string[];
  scientificTerms: string[];
  laymanTerms: string[];
  description: string;
}> = {
  // ═══════════════════════════════════════════════════════════════════════════
  // MUSCULOSKELETAL SYSTEM
  // ═══════════════════════════════════════════════════════════════════════════
  osteoarthritis: {
    products: ["ArthroXtra", "ZaminoCal Plus", "COOLROLL"],
    scientificTerms: ["osteoarthritis", "degenerative joint disease", "osteochondral", "chondromalacia", "synovitis", "cartilage degradation", "subchondral sclerosis", "joint space narrowing"],
    laymanTerms: ["joint pain", "knee pain", "back pain", "stiff joints", "aching joints", "bone pain", "hurting joints", "sore joints"],
    description: "Degenerative joint condition affecting cartilage and underlying bone"
  },
  rheumatoid_arthritis: {
    products: ["ArthroXtra", "Quad-Reishi", "ZaminoCal Plus"],
    scientificTerms: ["rheumatoid arthritis", "autoimmune arthritis", "rheumatoid factor", "anti-CCP", "synovial inflammation", "erosive arthritis", "polyarthritis"],
    laymanTerms: ["arthritis", "joint inflammation", "swollen joints", "painful joints"],
    description: "Autoimmune condition causing joint inflammation and pain"
  },
  osteoporosis: {
    products: ["ZaminoCal Plus", "Femicalcium D3 Tablet", "Calcium & Vitamin D3 Milk Tablet"],
    scientificTerms: ["osteoporosis", "osteopenia", "bone mineral density", "BMD", "trabecular bone loss", "vertebral compression fracture", "bone resorption"],
    laymanTerms: ["weak bones", "bone loss", "fragile bones", "bone density", "calcium deficiency"],
    description: "Progressive loss of bone density and strength"
  },
  muscle_spasms: {
    products: ["ArthroXtra", "ZaminoCal Plus", "COOLROLL", "Probio 3+"],
    scientificTerms: ["muscle spasm", "myalgia", "fibromyalgia", "muscle cramp", "myofascial pain", "trigger points", "muscle tension", "tetany"],
    laymanTerms: ["muscle cramp", "cramping", "tight muscles", "muscle ache", "sore muscles", "spasm"],
    description: "Involuntary muscle contraction causing pain and discomfort"
  },
  sciatica: {
    products: ["ArthroXtra", "Cerebrain", "ZaminoCal Plus"],
    scientificTerms: ["sciatica", "lumbar radiculopathy", "sciatic nerve compression", "piriformis syndrome", "lumbar disc herniation", "nerve root compression"],
    laymanTerms: ["sciatica", "back pain", "leg pain", "lower back pain", "pain down leg"],
    description: "Pain radiating along the sciatic nerve from lower back to leg"
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // CARDIOVASCULAR SYSTEM
  // ═══════════════════════════════════════════════════════════════════════════
  hypertension: {
    products: ["MicrO2 Cycle", "4 in 1 Reishi Coffee", "Relivin Tea"],
    scientificTerms: ["hypertension", "high blood pressure", "essential hypertension", "systolic hypertension", "diastolic hypertension", "prehypertension", "elevated blood pressure"],
    laymanTerms: ["high blood pressure", "blood pressure", "hypertension"],
    description: "Persistently elevated arterial blood pressure"
  },
  hypotension: {
    products: ["MicrO2 Cycle", "4 in 1 Ginseng Coffee", "4 in 1 Cordyceps Coffee"],
    scientificTerms: ["hypotension", "low blood pressure", "orthostatic hypotension", "postural hypotension", "circulatory insufficiency"],
    laymanTerms: ["low blood pressure", "dizziness", "fainting", "feeling faint"],
    description: "Abnormally low blood pressure"
  },
  hypercholesterolemia: {
    products: ["Detoxilive Pro Oil Capsules", "MicrO2 Cycle", "Veggie Veggie"],
    scientificTerms: ["hypercholesterolemia", "dyslipidemia", "elevated LDL", "high cholesterol", "hyperlipidemia", "atherogenic", "lipid profile"],
    laymanTerms: ["cholesterol", "high cholesterol", "fats in blood", "blood fats"],
    description: "Elevated levels of cholesterol in the blood"
  },
  cardiovascular_disease: {
    products: ["MicrO2 Cycle", "Detoxilive Pro Oil Capsules", "Quad-Reishi", "4 in 1 Reishi Coffee"],
    scientificTerms: ["cardiovascular disease", "atherosclerosis", "coronary artery disease", "cardiomyopathy", "angina pectoris", "myocardial infarction", "ischemic heart disease", "heart failure"],
    laymanTerms: ["heart disease", "heart problem", "heart condition", "clogged arteries", "blocked arteries"],
    description: "Diseases affecting the heart and blood vessels"
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // NEUROLOGICAL SYSTEM
  // ═══════════════════════════════════════════════════════════════════════════
  cognitive_decline: {
    products: ["Cerebrain", "NMN SHARP MIND", "4 in 1 Ginseng Coffee"],
    scientificTerms: ["cognitive decline", "dementia", "Alzheimer's disease", "amnesia", "cognitive impairment", "neurodegeneration", "neuronal loss", "synaptic dysfunction"],
    laymanTerms: ["memory loss", "forgetfulness", "brain fog", "can't remember", "confusion", "dementia"],
    description: "Progressive loss of cognitive function and memory"
  },
  neuropathy: {
    products: ["Cerebrain", "NMN SHARP MIND", "ZaminoCal Plus"],
    scientificTerms: ["neuropathy", "peripheral neuropathy", "polyneuropathy", "neuralgia", "paresthesia", "neurodegeneration", "nerve damage", "demyelination"],
    laymanTerms: ["nerve pain", "numbness", "tingling", "pins and needles", "burning sensation", "nerve damage"],
    description: "Damage or dysfunction of peripheral nerves"
  },
  migraine: {
    products: ["Cerebrain", "Relivin Tea", "COOLROLL"],
    scientificTerms: ["migraine", "migraine with aura", "migraine without aura", "chronic migraine", "migrainous", "photonophobia", "hemiplegic migraine"],
    laymanTerms: ["migraine", "severe headache", "head pain", "throbbing headache"],
    description: "Recurrent headache disorder with intense pain"
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // INFECTIOUS DISEASES
  // ═══════════════════════════════════════════════════════════════════════════
  malaria: {
    products: ["Quad-Reishi", "Pure & Broken Ganoderma Spores", "Vitamin C Chewable Tablet", "4 in 1 Ginseng Coffee"],
    scientificTerms: ["malaria", "plasmodium", "falciparum", "vivax", "cerebral malaria", "malarial fever", "prophylaxis", "antimalarial"],
    laymanTerms: ["malaria", "malarial", "paludism", "fever", "chills", "shivering"],
    description: "Mosquito-borne parasitic infection causing fever, chills, and flu-like illness"
  },
  typhoid: {
    products: ["Quad-Reishi", "Probio 3+", "Vitamin C Chewable Tablet", "4 in 1 Reishi Coffee"],
    scientificTerms: ["typhoid fever", "enteric fever", "salmonella typhi", "paratyphoid", "abdominal typhoid"],
    laymanTerms: ["typhoid", "typhoid fever", "enteric fever"],
    description: "Bacterial infection causing prolonged fever and gastrointestinal symptoms"
  },
  std_sti: {
    products: ["Quad-Reishi", "Pure & Broken Ganoderma Spores", "Detoxilive Pro Oil Capsules", "Refined Yunzhi Essence"],
    scientificTerms: ["sexually transmitted infection", "STI", "sexually transmitted disease", "STD", "chlamydia", "gonorrhea", "syphilis", "genital herpes", "HPV", "human papillomavirus", "trichomoniasis", "pelvic inflammatory disease", "PID"],
    laymanTerms: ["std", "sti", "sexually transmitted", "infection", "venereal disease", "veneral"],
    description: "Infections transmitted through sexual contact"
  },
  hernia: {
    products: ["ArthroXtra", "Probio 3+", "Veggie Veggie"],
    scientificTerms: ["hernia", "inguinal hernia", "umbilical hernia", "hiatal hernia", "incisional hernia", "ventral hernia", "protrusion", "herniation"],
    laymanTerms: ["hernia", "rupture", "bulge", "swelling", "protrusion"],
    description: "Protrusion of an organ through the wall of the cavity containing it"
  },
  piles_hemorrhoids: {
    products: ["ConstiRelax", "Detoxilive Pro Oil Capsules", "Probio 3+", "Veggie Veggie"],
    scientificTerms: ["hemorrhoids", "piles", "internal hemorrhoids", "external hemorrhoids", "thrombosed hemorrhoids", "rectal bleeding", "anal fissure"],
    laymanTerms: ["piles", "hemorrhoids", "pilosi", "rectal pain", "anal pain", "backside pain"],
    description: "Swollen blood vessels in the rectum and anus"
  },
  fibroids: {
    products: ["Feminergy", "Femibiotics", "Detoxilive Pro Oil Capsules", "FemiVitamins Tablet"],
    scientificTerms: ["uterine fibroids", "leiomyoma", "myoma", "uterine myoma", "fibroid tumors", "metrorrhagia"],
    laymanTerms: ["fibroid", "fibroids", "uterine fibroid", "womb fibroid", "tumor"],
    description: "Noncancerous growths in the uterus"
  },
  cysts_ovarian: {
    products: ["Feminergy", "Femibiotics", "FemiCare Feminine Cleanser", "Quad-Reishi"],
    scientificTerms: ["ovarian cyst", "dermoid cyst", "endometrioma", "polycystic ovary", "PCOS", "adnexal mass", "ovarian mass"],
    laymanTerms: ["cyst", "ovarian cyst", "pcos", "polycystic", "ovary"],
    description: "Fluid-filled sacs on or in the ovary"
  },
  gout: {
    products: ["ArthroXtra", "ZaminoCal Plus", "COOLROLL"],
    scientificTerms: ["gout", "gouty arthritis", "hyperuricemia", "urate crystals", "podagra", "urate nephropathy"],
    laymanTerms: ["gout", "gouty", "uric acid", "swollen toe", "painful joints"],
    description: "Form of inflammatory arthritis caused by excess uric acid"
  },
  prostate_conditions: {
    products: ["ProstatRelax", "Xpower Man Plus", "Novel-Depile Capsules"],
    scientificTerms: ["benign prostatic hyperplasia", "BPH", "prostatitis", "prostate enlargement", "urinary retention", "prostate cancer screening"],
    laymanTerms: ["prostate", "prostate problem", "enlarged prostate", "prostate enlargement", "peeing problem", "difficulty urinating"],
    description: "Conditions affecting the prostate gland"
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // IMMUNE SYSTEM
  // ═══════════════════════════════════════════════════════════════════════════
  immunodeficiency: {
    products: ["Quad-Reishi", "Pure & Broken Ganoderma Spores", "Refined Yunzhi Essence", "Vitamin C Chewable Tablet"],
    scientificTerms: ["immunodeficiency", "immune suppression", "immune dysfunction", "immunocompromised", "reduced immunity", "T-cell dysfunction"],
    laymanTerms: ["weak immune system", "getting sick often", "low immunity", "can't fight infections"],
    description: "Reduced ability of the immune system to fight infections"
  },
  autoimmune_disorders: {
    products: ["Quad-Reishi", "Pure & Broken Ganoderma Spores", "Detoxilive Pro Oil Capsules"],
    scientificTerms: ["autoimmune disease", "autoimmunity", "lupus", "psoriasis", "Hashimoto's", "Graves' disease", "autoimmune response"],
    laymanTerms: ["autoimmune", "lupus", "autoimmune disease", "body attacking itself"],
    description: "Conditions where the immune system attacks the body"
  },
  viral_infections: {
    products: ["Quad-Reishi", "Pure & Broken Ganoderma Spores", "Refined Yunzhi Essence", "Vitamin C Chewable Tablet"],
    scientificTerms: ["viral infection", "viremia", "viral load", "antiviral immunity", "viral replication", "herpes", "HPV", "hepatitis"],
    laymanTerms: ["virus", "viral infection", "herpes", "hepatitis", "HPV", "infection"],
    description: "Infections caused by viruses"
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // METABOLIC / ENDOCRINE
  // ═══════════════════════════════════════════════════════════════════════════
  diabetes_mellitus: {
    products: ["Relivin Tea", "GymEase Tea", "4 in 1 Ginseng Coffee", "Detoxilive Pro Oil Capsules"],
    scientificTerms: ["diabetes mellitus", "type 1 diabetes", "type 2 diabetes", "hyperglycemia", "insulin resistance", "glycemic control", "HbA1c", "glucose intolerance", "metabolic syndrome"],
    laymanTerms: ["diabetes", "high blood sugar", "sugar", "blood sugar", "glucose", "insulin"],
    description: "Metabolic disorder affecting blood sugar regulation"
  },
  thyroid_dysfunction: {
    products: ["GymEffect Tablets", "Detoxilive Pro Oil Capsules", "Elements", "Relivin Tea"],
    scientificTerms: ["hypothyroidism", "hyperthyroidism", "goiter", "thyroid dysfunction", "Hashimoto's thyroiditis", "Graves' disease", "TSH", "thyroxine"],
    laymanTerms: ["thyroid", "thyroid problem", "underactive thyroid", "overactive thyroid", "goiter"],
    description: "Dysfunction of the thyroid gland"
  },
  obesity: {
    products: ["Ez-Xlim Tablets", "Veggie Veggie", "Elements", "4 in 1 Ginseng Coffee"],
    scientificTerms: ["obesity", "BMI", "adiposity", "central obesity", "visceral fat", "metabolic syndrome", "overweight", "body composition"],
    laymanTerms: ["weight", "fat", "obese", "overweight", "belly fat", "lose weight", "slim"],
    description: "Excessive body fat accumulation"
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // GASTROINTESTINAL
  // ═══════════════════════════════════════════════════════════════════════════
  digestive_disorders: {
    products: ["Probio 3+", "ConstiRelax", "Veggie Veggie", "Detoxilive Pro Oil Capsules"],
    scientificTerms: ["gastroesophageal reflux", "GERD", "peptic ulcer", "gastritis", "dyspepsia", "irritable bowel syndrome", "IBS", "inflammatory bowel disease", "Crohn's disease", "ulcerative colitis"],
    laymanTerms: ["stomach", "ulcer", "acid reflux", "indigestion", "bloating", "gut problem", "stomach pain"],
    description: "Disorders of the digestive tract"
  },
  constipation: {
    products: ["ConstiRelax", "Probio 3+", "Veggie Veggie"],
    scientificTerms: ["constipation", "fecal impaction", "slow transit constipation", "functional constipation", "obstructed defecation"],
    laymanTerms: ["constipation", "can't poop", "blocked", "stuck", "constipated"],
    description: "Difficulty passing stool regularly"
  },
  liver_disease: {
    products: ["Detoxilive Pro Oil Capsules", "Quad-Reishi", "Relivin Tea"],
    scientificTerms: ["hepatitis", "fatty liver", "hepatomegaly", "liver cirrhosis", "hepatic steatosis", "liver dysfunction", "liver enzymes", "detoxification"],
    laymanTerms: ["liver", "liver problem", "liver disease", "fatty liver", "detox"],
    description: "Conditions affecting liver function"
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // RESPIRATORY
  // ═══════════════════════════════════════════════════════════════════════════
  asthma: {
    products: ["Quad-Reishi", "Pure & Broken Ganoderma Spores", "MicrO2 Cycle"],
    scientificTerms: ["asthma", "bronchospasm", "airway inflammation", "wheezing", "bronchodilation", "pulmonary function", "respiratory distress"],
    laymanTerms: ["asthma", "breathing difficulty", "wheezing", "can't breathe", "chest tight"],
    description: "Chronic respiratory condition with airway inflammation"
  },
  respiratory_infections: {
    products: ["Quad-Reishi", "Pure & Broken Ganoderma Spores", "Refined Yunzhi Essence"],
    scientificTerms: ["pneumonia", "bronchitis", "upper respiratory infection", "URI", "lower respiratory infection", "pharyngitis", "laryngitis"],
    laymanTerms: ["cough", "cold", "flu", "chest infection", "respiratory infection", "bronchitis"],
    description: "Infections affecting the respiratory tract"
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // URINARY / RENAL
  // ═══════════════════════════════════════════════════════════════════════════
  urinary_tract_infection: {
    products: ["Detoxilive Pro Oil Capsules", "Relivin Tea", "Veggie Veggie"],
    scientificTerms: ["urinary tract infection", "UTI", "cystitis", "pyelonephritis", "bacteriuria", "dysuria", "urethritis"],
    laymanTerms: ["UTI", "urinary infection", "bladder infection", "burning urination"],
    description: "Infection in any part of the urinary system"
  },
  kidney_disease: {
    products: ["Detoxilive Pro Oil Capsules", "Relivin Tea", "Veggie Veggie"],
    scientificTerms: ["chronic kidney disease", "CKD", "renal insufficiency", "nephropathy", "glomerulonephritis", "kidney stones", "nephrolithiasis", "renal failure"],
    laymanTerms: ["kidney", "kidney problem", "kidney disease", "kidney stone", "renal"],
    description: "Conditions affecting kidney function"
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // WOMEN'S HEALTH
  // ═══════════════════════════════════════════════════════════════════════════
  menstrual_disorders: {
    products: ["Feminergy", "Femibiotics", "FemiVitamins Tablet"],
    scientificTerms: ["dysmenorrhea", "amenorrhea", "menorrhagia", "premenstrual syndrome", "PMS", "irregular periods", "oligomenorrhea", "menstrual cramps"],
    laymanTerms: ["period pain", "menstrual cramps", "irregular periods", "PMS", "heavy periods", "missed period"],
    description: "Disorders related to the menstrual cycle"
  },
  menopause: {
    products: ["Feminergy", "YouthEver", "FemiVitamins Tablet"],
    scientificTerms: ["menopause", "perimenopause", "postmenopause", "hot flashes", "vasomotor symptoms", "estrogen deficiency", "hormone replacement"],
    laymanTerms: ["menopause", "hot flashes", "menopausal", "hormonal change", "change of life"],
    description: "Natural cessation of menstrual periods"
  },
  vaginal_health: {
    products: ["Femibiotics", "FemiCare Feminine Cleanser"],
    scientificTerms: ["vaginosis", "bacterial vaginosis", "candidiasis", "vulvovaginal", "vaginal dysbiosis", "pH imbalance", "vaginal flora"],
    laymanTerms: ["vaginal", "yeast infection", "feminine health", "vaginal discharge"],
    description: "Conditions affecting vaginal health and flora"
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // MEN'S HEALTH
  // ═══════════════════════════════════════════════════════════════════════════
  erectile_dysfunction: {
    products: ["Xpower Man Plus", "Xpower Man Coffee", "NMN DUO RELEASE"],
    scientificTerms: ["erectile dysfunction", "impotence", "sexual dysfunction", "male infertility", "low testosterone", "hypogonadism", "libido"],
    laymanTerms: ["erectile", "impotence", "sexual performance", "low libido", "bedroom problems"],
    description: "Difficulty achieving or maintaining an erection"
  },
  // ═══════════════════════════════════════════════════════════════════════════
  // SKIN / DERMATOLOGY
  // ═══════════════════════════════════════════════════════════════════════════
  dermatological_conditions: {
    products: ["YouthEver", "Anatic Herbal Essence Soap", "Derma-Repair Moisture Lock"],
    scientificTerms: ["dermatitis", "eczema", "psoriasis", "acne vulgaris", "melasma", "hyperpigmentation", "xerosis", "keratosis pilaris"],
    laymanTerms: ["skin problem", "acne", "rash", "eczema", "dry skin", "skin condition", "blemishes"],
    description: "Conditions affecting the skin"
  },
  aging_skin: {
    products: ["YouthEver", "Suma Grand Beauty Set", "Derma-Repair Moisture Lock"],
    scientificTerms: ["photoaging", "wrinkles", "loss of elasticity", "collagen degradation", "oxidative stress", "free radical damage", "telomere shortening"],
    laymanTerms: ["aging", "wrinkles", "getting old", "youthful", "anti-aging", "skin aging"],
    description: "Age-related changes in skin appearance"
  },
  wound_healing: {
    products: ["Derma-Repair Moisture Lock", "Quad-Reishi", "Anatic Herbal Essence Soap"],
    scientificTerms: ["wound healing", "tissue repair", "scar formation", "fibrosis", "re-epithelialization", "collagen synthesis"],
    laymanTerms: ["wound", "cut", "healing", "surgery recovery", "scar", "bruise", "injury"],
    description: "Process of tissue repair after injury"
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // OPHTHALMOLOGY
  // ═══════════════════════════════════════════════════════════════════════════
  ocular_conditions: {
    products: ["Sharp Vision Chewable Tablet", "Cerebrain", "ZaminoCal Plus"],
    scientificTerms: ["cataract", "glaucoma", "macular degeneration", "retinopathy", "conjunctivitis", "dry eye syndrome", "keratoconus", "presbyopia"],
    laymanTerms: ["eye", "eyes", "vision", "eyesight", "cataract", "glaucoma", "blurry vision", "eye pain", "seeing problems"],
    description: "Conditions affecting the eyes and vision"
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // ENERGY / FATIGUE
  // ═══════════════════════════════════════════════════════════════════════════
  chronic_fatigue: {
    products: ["NMN DUO RELEASE", "4 in 1 Ginseng Coffee", "GymEffect Tablets", "4 in 1 Cordyceps Coffee"],
    scientificTerms: ["chronic fatigue syndrome", "CFS", "ME/CFS", "adrenal fatigue", "hypothalamic-pituitary-adrenal axis", "HPA axis dysfunction", "energy metabolism", "mitochondrial dysfunction"],
    laymanTerms: ["tired", "fatigue", "exhaustion", "no energy", "weak", "exhausted", "low energy", "feeling tired", "need energy"],
    description: "Persistent tiredness not relieved by rest"
  },
  athletic_performance: {
    products: ["GymEffect Tablets", "4 in 1 Cordyceps Coffee", "ZaminoCal Plus"],
    scientificTerms: ["VO2 max", "anaerobic threshold", "lactic acid", "muscle glycogen", "exercise performance", "endurance", "muscle recovery", "creatine supplementation"],
    laymanTerms: ["exercise", "workout", "gym", "fitness", "athletic", "sports", "performance"],
    description: "Enhancing physical performance and recovery"
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // SLEEP / MENTAL HEALTH
  // ═══════════════════════════════════════════════════════════════════════════
  sleep_disorders: {
    products: ["Relivin Tea", "4 in 1 Reishi Coffee", "SLEEP BEAUTY Tablet"],
    scientificTerms: ["insomnia", "sleep apnea", "circadian rhythm", "melatonin", "sleep latency", "sleep hygiene", "hypersomnia", "parasomnia"],
    laymanTerms: ["insomnia", "can't sleep", "trouble sleeping", "sleep problem", "not sleeping", "sleepless"],
    description: "Difficulty falling or staying asleep"
  },
  anxiety_depression: {
    products: ["Relivin Tea", "4 in 1 Reishi Coffee", "NMN SHARP MIND", "4 in 1 Ginseng Coffee"],
    scientificTerms: ["anxiety disorder", "generalized anxiety", "depression", "major depressive disorder", "serotonin", "dopamine", "stress response", "cortisol"],
    laymanTerms: ["anxiety", "depression", "stress", "worried", "nervous", "mental health", "feeling down"],
    description: "Mental health conditions affecting mood and well-being"
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // ALLERGIES
  // ═══════════════════════════════════════════════════════════════════════════
  allergic_conditions: {
    products: ["Quad-Reishi", "Pure & Broken Ganoderma Spores", "Detoxilive Pro Oil Capsules"],
    scientificTerms: ["allergic rhinitis", "anaphylaxis", "histamine", "IgE", "atopic dermatitis", "urticaria", "hay fever", "allergic reaction"],
    laymanTerms: ["allergy", "allergies", "allergic", "hay fever", "hives", "rash", "itching", "sneezing", "rhinitis"],
    description: "Immune responses to normally harmless substances"
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // ORAL HEALTH
  // ═══════════════════════════════════════════════════════════════════════════
  dental_conditions: {
    products: ["Detoxilive Pro Oil Capsules", "ZaminoCal Plus", "Veggie Veggie"],
    scientificTerms: ["periodontal disease", "gingivitis", "dental caries", "oral hygiene", "periodontitis", "tooth decay", "gum disease"],
    laymanTerms: ["teeth", "gum", "dental", "oral", "toothache", "mouth", "gingivitis", "dental health"],
    description: "Conditions affecting teeth and gums"
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // CHILDREN'S HEALTH
  // ═══════════════════════════════════════════════════════════════════════════
  pediatric_conditions: {
    products: ["Dr Cow Smart Gummies", "Dr Cow Calcium Milk Candy", "Sharp Vision Chewable Tablet", "Vitamin C Chewable Tablet", "Calcium & Vitamin D3 Milk Tablet"],
    scientificTerms: ["pediatric", "childhood development", "growth retardation", "nutritional deficiency", "rickets", "failure to thrive", "pediatric supplementation"],
    laymanTerms: ["child", "kid", "children", "baby", "growing", "son", "daughter", "toddler", "infant", "young"],
    description: "Health conditions in children"
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // ANTI-AGING / LONGEVITY
  // ═══════════════════════════════════════════════════════════════════════════
  aging_longevity: {
    products: ["NMN DUO RELEASE", "NMN SHARP MIND", "YouthEver", "Pure & Broken Ganoderma Spores"],
    scientificTerms: ["cellular aging", "telomere", "NAD+", "NMN", "senescence", "longevity", "anti-aging", "oxidative stress", "free radicals", "antioxidant"],
    laymanTerms: ["aging", "anti-aging", "longevity", "youthful", "old age", "senior", "elderly", "youth", "get younger"],
    description: "Promoting healthy aging and longevity"
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // DETOX / LIVER
  // ═══════════════════════════════════════════════════════════════════════════
  detoxification: {
    products: ["Detoxilive Pro Oil Capsules", "Pure & Broken Ganoderma Spores", "Veggie Veggie"],
    scientificTerms: ["detoxification", "hepatic detox", "Phase I/II detox", "xenobiotic metabolism", "antioxidant defense", "glutathione", "liver support"],
    laymanTerms: ["detox", "cleanse", "liver detox", "clean body", "purify"],
    description: "Supporting the body's natural detoxification processes"
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // BLOOD / HEMATOLOGY
  // ═══════════════════════════════════════════════════════════════════════════
  anemia: {
    products: ["Femicalcium D3 Tablet", "Vitamin C Chewable Tablet", "ZaminoCal Plus"],
    scientificTerms: ["anemia", "iron deficiency anemia", "hemoglobin", "hematocrit", "megaloblastic anemia", "sickle cell", "thalassemia"],
    laymanTerms: ["anemia", "low blood", "pale", "iron deficiency", "weak blood", "blood deficiency"],
    description: "Deficiency in red blood cells or hemoglobin"
  },

  // ═══════════════════════════════════════════════════════════════════════════
  // NUTRITIONAL DEFICIENCY
  // ═══════════════════════════════════════════════════════════════════════════
  nutritional_deficiency: {
    products: ["Veggie Veggie", "Elements", "FemiVitamins Tablet", "ZaminoCal Plus"],
    scientificTerms: ["vitamin deficiency", "mineral deficiency", "malabsorption", "nutritional gap", "micronutrient", "vitamin D deficiency", "B12 deficiency", "iron deficiency"],
    laymanTerms: ["vitamin", "mineral", "supplement", "multivitamin", "deficiency", "nutrition", "lack of vitamins"],
    description: "Insufficient intake or absorption of essential nutrients"
  },
};

/**
 * Expand the filler products pool to use ALL 45+ products.
 * This ensures recommendations rotate through the full catalog.
 */
export const EXPANDED_FILLER_PRODUCTS: { name: string; reason: string; conditions: string[] }[] = [
  // Immune System
  { name: "Quad-Reishi", reason: "whole-body immune balance", conditions: ["immune", "infection", "virus", "cold", "flu", "sick", "allergy"] },
  { name: "Pure & Broken Ganoderma Spores", reason: "advanced immune modulation", conditions: ["immune", "cancer", "hiv", "autoimmune"] },
  { name: "Pure & Broken Ganoderma Spores Oil", reason: "concentrated immune support", conditions: ["immune", "inflammation", "autoimmune"] },
  { name: "Refined Yunzhi Essence", reason: "immune system support", conditions: ["immune", "cancer", "virus"] },
  
  // Energy & Performance
  { name: "NMN DUO RELEASE", reason: "cellular energy & NAD+ boost", conditions: ["energy", "aging", "fatigue", "wellness", "general"] },
  { name: "NMN SHARP MIND", reason: "brain energy & cognitive support", conditions: ["brain", "memory", "focus", "mental"] },
  { name: "4 in 1 Ginseng Coffee", reason: "daily energy & vitality", conditions: ["energy", "stamina", "vitality", "morning"] },
  { name: "4 in 1 Cordyceps Coffee", reason: "athletic performance & energy", conditions: ["exercise", "workout", "athletic", "energy"] },
  { name: "4 in 1 Reishi Coffee", reason: "immune-boosting energy", conditions: ["energy", "immune", "morning"] },
  { name: "GymEffect Capsules", reason: "pre-workout performance", conditions: ["exercise", "workout", "gym", "fitness", "athletic"] },
  
  // Bone & Joint
  { name: "ArthroXtra", reason: "joint health & mobility", conditions: ["joint", "arthritis", "knee", "back", "mobility", "bone", "cartilage"] },
  { name: "ZaminoCal Plus", reason: "bone & mineral support", conditions: ["bone", "calcium", "osteoporosis", "joint", "mineral"] },
  
  // Digestive Health
  { name: "Probio 3+", reason: "gut flora balance", conditions: ["digestion", "gut", "stomach", "probiotic", "bloating"] },
  { name: "ConstiRelax Solution", reason: "digestive relief", conditions: ["constipation", "digestion", "gut", "bowel"] },
  { name: "Detoxilive Pro Oil", reason: "liver detox & cleansing", conditions: ["liver", "detox", "cleanse", "digestion", "metabolism"] },
  { name: "Veggie Veggie", reason: "plant-based nutrition", conditions: ["nutrition", "greens", "vegetable", "diet", "weight"] },
  
  // Women's Health
  { name: "Feminergy", reason: "feminine energy & vitality", conditions: ["women", "feminine", "energy", "hormonal"] },
  { name: "YouthEver", reason: "youthful skin & anti-aging", conditions: ["skin", "aging", "beauty", "wrinkles", "women"] },
  { name: "FemiCare Feminine Cleanser", reason: "intimate hygiene", conditions: ["women", "feminine", "hygiene", "vaginal"] },
  { name: "Femibiotics", reason: "feminine flora balance", conditions: ["women", "feminine", "digestion", "vaginal"] },
  { name: "FemiVitamins Tablet", reason: "complete women's nutrition", conditions: ["women", "vitamin", "nutrition", "health"] },
  { name: "Femicalcium D3 Tablet", reason: "women's bone health", conditions: ["women", "bone", "calcium", "osteoporosis"] },
  
  // Men's Health
  { name: "ProstatRelax", reason: "prostate health", conditions: ["prostate", "men", "urinary"] },
  { name: "Xpower Man Plus", reason: "male vitality & energy", conditions: ["men", "sexual", "energy", "libido"] },
  { name: "Xpower Man Coffee", reason: "male energy & performance", conditions: ["men", "energy", "sexual", "vitality"] },
  
  // Brain & Nerves
  { name: "Cerebrain", reason: "cognitive function & memory", conditions: ["brain", "memory", "focus", "mental", "nerve"] },
  
  // Heart & Blood
  { name: "MicrO2 Cycle Tablets", reason: "cardiovascular & circulation", conditions: ["heart", "blood pressure", "circulation", "blood"] },
  
  // Weight Management
  { name: "Ez-Xlim", reason: "healthy weight management", conditions: ["weight", "fat", "metabolism", "slim"] },
  { name: "Elements", reason: "low-calorie nutrition", conditions: ["weight", "diet", "nutrition", "low-calorie"] },
  
  // Children's Health
  { name: "Dr Cow Smart Gummies", reason: "children's growth & development", conditions: ["child", "kid", "children", "growth", "development"] },
  { name: "Dr Cow Calcium Milk Candy", reason: "children's bone health", conditions: ["child", "kid", "bone", "calcium", "growing"] },
  { name: "Sharp Vision Chewable Tablet", reason: "children's eye health", conditions: ["eye", "vision", "child", "kid"] },
  { name: "Vitamin C Chewable Tablet", reason: "children's immune support", conditions: ["child", "kid", "immune", "vitamin"] },
  { name: "Calcium & Vitamin D3 Milk Tablet", reason: "children's bone development", conditions: ["child", "bone", "calcium", "growing"] },
  
  // Sleep & Stress
  { name: "Relivin Tea", reason: "relaxation & wellness", conditions: ["stress", "sleep", "relax", "calm", "tea"] },
  { name: "SLEEP BEAUTY Tablet", reason: "restful sleep support", conditions: ["sleep", "insomnia", "rest", "beauty"] },
  
  // Beauty & Skin
  { name: "Anatic Herbal Essence Soap", reason: "natural skin care", conditions: ["skin", "beauty", "soap", "cleansing", "dermatological"] },
  { name: "Derma-Repair Moisture Lock", reason: "skin nourishment", conditions: ["skin", "moisture", "dry skin", "healing", "dermatological"] },
  // The Youth Essence skincare line (book-taught, Suma Grand regimen):
  // these catalogue products previously had NO path into any answer. They
  // surface only for skin/beauty conditions, never for a fever or a knee.
  { name: "Youth Refreshing Facial Cleanser", reason: "gentle daily cleanse (book's step 1)", conditions: ["skin", "beauty", "cleansing", "face", "dermatological"] },
  { name: "Youth Essence Toner", reason: "firming, hydrating toner (book's step 2)", conditions: ["skin", "beauty", "face", "aging", "dermatological"] },
  { name: "Youth Essence Facial Mask", reason: "revitalizing facial mask (book's step 3)", conditions: ["skin", "beauty", "face", "dermatological"] },
  { name: "Youth Essence Facial Cream", reason: "collagen-boosting facial cream (book's step 4)", conditions: ["skin", "beauty", "wrinkles", "aging", "dermatological"] },
  { name: "Youth Essence Lotion", reason: "brightening, nourishing lotion (book's step 5)", conditions: ["skin", "beauty", "brightening", "aging", "dermatological"] },
  
  // Respiratory
  { name: "GymEase Tea", reason: "metabolic health tea", conditions: ["diabetes", "blood sugar", "metabolism", "tea"] },
  
  // Dental
  { name: "Dr.Ts Toothpaste", reason: "oral health", conditions: ["teeth", "gum", "dental", "oral"] },
  
  // Pain & Inflammation
  { name: "COOLROLL", reason: "topical pain relief", conditions: ["pain", "headache", "muscle", "topical"] },
  { name: "NTDiarr Pills 50's", reason: "digestive relief", conditions: ["diarrhea", "digestion", "stomach"] },

  // Hair Support
  { name: "Novel-Depile Capsules", reason: "hair growth support", conditions: ["hair", "growth", "biotin"] },
];

/**
 * Get all scientific terms from the medical conditions
 */
export function getAllScientificTerms(): string[] {
  const terms: string[] = [];
  for (const condition of Object.values(MEDICAL_CONDITIONS)) {
    terms.push(...condition.scientificTerms);
  }
  return [...new Set(terms)];
}

/**
 * Match a message to medical conditions using both scientific and layman terms
 */
export function matchMessageToConditions(
  message: string
): { condition: string; score: number; products: string[] }[] {
  const lowerMessage = message.toLowerCase();
  const results: { condition: string; score: number; products: string[] }[] = [];

  for (const [conditionKey, condition] of Object.entries(MEDICAL_CONDITIONS)) {
    let score = 0;

    // Check scientific terms (higher weight)
    for (const term of condition.scientificTerms) {
      if (lowerMessage.includes(term.toLowerCase())) {
        score += 3; // Scientific terms get higher weight
      }
    }

    // Check layman terms (standard weight)
    for (const term of condition.laymanTerms) {
      if (lowerMessage.includes(term.toLowerCase())) {
        score += 1;
      }
    }

    if (score > 0) {
      results.push({
        condition: conditionKey,
        score,
        products: condition.products,
      });
    }
  }

  // Sort by score descending
  return results.sort((a, b) => b.score - a.score);
}
