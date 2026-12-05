/**
 * BF SUMA — ADVANCED SCIENTIFIC PRODUCT ANALYSIS AI
 * 
 * This is the central intelligence layer behind the Product Recommendation Engine.
 * It analyzes customer problems scientifically, understands medical/biological terminology,
 * and intelligently identifies the most relevant BF SUMA products from the COMPLETE 45-PRODUCT CATALOGUE.
 * 
 * Architecture: Customer Problem → Scientific Analysis → Biological Understanding → 
 * Complete 45-Product Analysis → Product Relevance Matching → Ranking → Recommendation
 */

// ═══════════════════════════════════════════════════════════════════════════════
// SCIENTIFIC KNOWLEDGE BASE — Medical, Biological, Biochemical Terminology
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Human body systems and their associated scientific terminology
 * The AI uses this to understand medical terms and connect them to health concerns
 */
export const BODY_SYSTEMS: Record<string, {
  scientificTerms: string[];
  laymanTerms: string[];
  relatedProducts: string[];
  biologicalProcesses: string[];
}> = {
  musculoskeletal: {
    scientificTerms: [
      "osteoarthritis", "rheumatoid arthritis", "cartilage", "synovial fluid",
      "bone mineral density", "osteoporosis", "osteopenia", "chondrocyte",
      "collagen type II", "glucosamine", "chondroitin", "MSM", "hyaluronic acid",
      "inflammation", "prostaglandins", "cyclooxygenase", "COX-2",
      "tendon", "ligament", "fascia", "myofascial", "fibromyalgia",
      "lumbar", "cervical", "thoracic", "radiculopathy", "sciatica"
    ],
    laymanTerms: [
      "joint pain", "knee pain", "back pain", "stiff joints", "arthritis",
      "bone pain", "muscle pain", "muscle cramp", "sprain", "strain",
      "swollen joints", "aching bones", "stiff back", "neck pain"
    ],
    relatedProducts: ["ArthroXtra", "ZaminoCal Plus", "Femicalcium D3 Tablet", "GymEffect"],
    biologicalProcesses: [
      "cartilage degradation", "synovial inflammation", "bone resorption",
      "collagen synthesis", "calcium absorption", "bone remodeling"
    ]
  },
  cardiovascular: {
    scientificTerms: [
      "hypertension", "hypotension", "atherosclerosis", "hypercholesterolemia",
      "dyslipidemia", "myocardial", "ischemic", "angina", "cardiomyopathy",
      "arrhythmia", "thrombosis", "embolism", "atherogenic", "endothelial",
      "systolic", "diastolic", "pulse pressure", "blood viscosity",
      "homocysteine", "lipid profile", "LDL", "HDL", "triglycerides"
    ],
    laymanTerms: [
      "high blood pressure", "low blood pressure", "heart problem", "chest pain",
      "cholesterol", "blood circulation", "blocked arteries", "heart attack",
      "stroke", "blood clot", "varicose veins", "palpitations"
    ],
    relatedProducts: ["MicrO2 Cycle", "NMN DUO RELEASE", "Detoxilive Pro Oil Capsules", "4 in 1 Ginseng Coffee"],
    biologicalProcesses: [
      "vasodilation", "vasoconstriction", "platelet aggregation",
      "lipid metabolism", "oxygen delivery", "cardiac output"
    ]
  },
  neurological: {
    scientificTerms: [
      "cognitive decline", "neurodegeneration", "dementia", "Alzheimer",
      "Parkinson", "neuropathy", "polyneuropathy", "neuralgia", "paresthesia",
      "synaptic plasticity", "neurotransmitter", "acetylcholine", "dopamine",
      "serotonin", "GABA", "myelin", "demyelination", "neuroplasticity",
      "cerebrovascular", "ischemic stroke", "hemorrhagic stroke", "migraine"
    ],
    laymanTerms: [
      "memory loss", "brain fog", "forgetfulness", "confusion", "dementia",
      "nerve pain", "numbness", "tingling", "pins and needles", "headache",
      "migraine", "difficulty concentrating", "mental fatigue"
    ],
    relatedProducts: ["Cerebrain", "NMN SHARP MIND", "NMN DUO RELEASE", "4 in 1 Ginseng Coffee"],
    biologicalProcesses: [
      "neurotransmitter synthesis", "myelination", "synaptic transmission",
      "cerebral blood flow", "neuroprotection", "brain metabolism"
    ]
  },
  immune: {
    scientificTerms: [
      "immunodeficiency", "autoimmune", "immunocompromised", "T-cell",
      "B-cell", "natural killer cells", "cytokines", "interleukins",
      "interferon", "antibodies", "antigens", "immunoglobulin", "IgE",
      "histamine", "inflammation", "cytokine storm", "immune modulation",
      "viral infection", "bacterial infection", "fungal infection", "parasitic"
    ],
    laymanTerms: [
      "weak immune system", "getting sick often", "low immunity", "infection",
      "virus", "cold", "flu", "allergy", "autoimmune", "inflammation",
      "swollen lymph nodes", "fever", "recurrent infections"
    ],
    relatedProducts: ["Quad-Reishi", "Pure & Broken Ganoderma Spores", "Refined Yunzhi Essence", "NMN DUO RELEASE"],
    biologicalProcesses: [
      "immune response", "phagocytosis", "complement activation",
      "antibody production", "cell-mediated immunity", "immune surveillance"
    ]
  },
  metabolic: {
    scientificTerms: [
      "diabetes mellitus", "hyperglycemia", "hypoglycemia", "insulin resistance",
      "metabolic syndrome", "obesity", "BMI", "adiposity", "visceral fat",
      "leptin", "ghrelin", "thyroid", "hypothyroidism", "hyperthyroidism",
      "Hashimoto", "Graves", "adrenal", "cortisol", "testosterone",
      "estrogen", "progesterone", "hormonal imbalance", "endocrine"
    ],
    laymanTerms: [
      "diabetes", "high blood sugar", "blood sugar", "weight gain", "obesity",
      "thyroid problem", "hormonal imbalance", "fatigue", "metabolism slow",
      "belly fat", "overweight", "lose weight", "diet"
    ],
    relatedProducts: ["Relivin Tea", "GymEase Tea", "Ez-Xlim", "Veggie Veggie", "Detoxilive Pro Oil Capsules"],
    biologicalProcesses: [
      "glucose metabolism", "insulin secretion", "lipogenesis", "lipolysis",
      "basal metabolic rate", "thyroid hormone synthesis", "hormone regulation"
    ]
  },
  gastrointestinal: {
    scientificTerms: [
      "gastroesophageal reflux", "GERD", "peptic ulcer", "gastritis",
      "dyspepsia", "irritable bowel syndrome", "IBS", "inflammatory bowel",
      "Crohn", "ulcerative colitis", "constipation", "diarrhea", "bloating",
      "flatulence", "dysbiosis", "microbiome", "probiotics", "prebiotics",
      "hepatic", "liver", "cirrhosis", "fatty liver", "hepatitis",
      "gallbladder", "pancreatitis", "malabsorption"
    ],
    laymanTerms: [
      "stomach pain", "ulcer", "acid reflux", "indigestion", "bloating",
      "constipation", "diarrhea", "gas", "heartburn", "liver problem",
      "detox", "cleanse", "gut health", "digestion", "stomach upset"
    ],
    relatedProducts: ["Probio 3+", "ConstiRelax", "Veggie Veggie", "Detoxilive Pro Oil Capsules", "4 in 1 Ginseng Coffee"],
    biologicalProcesses: [
      "digestion", "absorption", "peristalsis", "gastric acid secretion",
      "bile production", "liver detoxification", "microbiome balance"
    ]
  },
  respiratory: {
    scientificTerms: [
      "asthma", "bronchospasm", "bronchodilation", "COPD", "emphysema",
      "pneumonia", "bronchitis", "pulmonary", "respiratory", "alveolar",
      "oxygen saturation", "spirometry", "FEV1", "FVC", "wheezing",
      "dyspnea", "hypoxia", "hypoxemia", "pleural"
    ],
    laymanTerms: [
      "asthma", "breathing difficulty", "wheezing", "cough", "chest tight",
      "shortness of breath", "lung problem", "respiratory infection"
    ],
    relatedProducts: ["Quad-Reishi", "Pure & Broken Ganoderma Spores", "4 in 1 Cordyceps Coffee"],
    biologicalProcesses: [
      "gas exchange", "mucociliary clearance", "bronchial smooth muscle contraction",
      "inflammatory response", "oxygen diffusion"
    ]
  },
  genitourinary: {
    scientificTerms: [
      "urinary tract infection", "UTI", "cystitis", "pyelonephritis",
      "nephropathy", "glomerulonephritis", "kidney stones", "nephrolithiasis",
      "renal failure", "dysuria", "hematuria", "proteinuria", "bacteriuria",
      "prostatic hyperplasia", "prostatitis", "erectile dysfunction",
      "infertility", "libido", "testosterone", "estrogen"
    ],
    laymanTerms: [
      "UTI", "bladder infection", "kidney problem", "kidney stone",
      "burning urination", "frequent urination", "prostate problem",
      "erectile dysfunction", "low libido", "sexual performance"
    ],
    relatedProducts: ["Detoxilive Pro Oil Capsules", "Relivin Tea", "ProstatRelax", "Xpower Man Plus"],
    biologicalProcesses: [
      "renal filtration", "urine formation", "bladder contraction",
      "prostate secretion", "testosterone production", "spermatogenesis"
    ]
  },
  reproductive: {
    scientificTerms: [
      "dysmenorrhea", "amenorrhea", "menorrhagia", "premenstrual syndrome",
      "PMS", "menopause", "perimenopause", "endometriosis", "fibroids",
      "ovarian cyst", "PCOS", "polycystic ovary", "infertility",
      "hormonal imbalance", "estrogen", "progesterone", "FSH", "LH",
      "vaginosis", "candidiasis", "bacterial vaginosis"
    ],
    laymanTerms: [
      "period pain", "irregular periods", "heavy periods", "missed period",
      "menopause", "hot flashes", "fibroids", "cyst", "PCOS",
      "vaginal infection", "yeast infection", "feminine health",
      "infertility", "can't conceive"
    ],
    relatedProducts: ["Feminergy", "Femibiotics", "FemiVitamins Tablet", "YouthEver"],
    biologicalProcesses: [
      "menstrual cycle", "ovulation", "hormone synthesis",
      "uterine contractions", "vaginal pH balance", "follicular development"
    ]
  },
  integumentary: {
    scientificTerms: [
      "dermatitis", "eczema", "psoriasis", "acne vulgaris", "melasma",
      "hyperpigmentation", "photoaging", "collagen degradation", "elastin",
      "keratinocyte", "melanocyte", "sebaceous", "wound healing",
      "tissue repair", "scar formation", "telomere", "oxidative stress"
    ],
    laymanTerms: [
      "skin problem", "acne", "pimple", "rash", "dry skin", "eczema",
      "wrinkles", "aging skin", "dull skin", "scars", "wound", "cut",
      "burn", "skin infection", "hair loss", "nail problems"
    ],
    relatedProducts: ["YouthEver", "Anatic Herbal Essence Soap", "Derma-Repair Moisture Lock"],
    biologicalProcesses: [
      "keratinization", "collagen synthesis", "wound healing",
      "melanin production", "sebum production", "skin barrier function"
    ]
  },
  ocular: {
    scientificTerms: [
      "cataract", "glaucoma", "macular degeneration", "retinopathy",
      "conjunctivitis", "keratoconus", "presbyopia", "myopia", "hyperopia",
      "retinal", "optic nerve", "intraocular pressure", "lutein",
      "zeaxanthin", "xerophthalmia", "photophobia"
    ],
    laymanTerms: [
      "eye problem", "vision loss", "blurry vision", "eye pain", "red eye",
      "cataract", "glaucoma", "floaters", "dry eyes", "eye strain",
      "seeing problems", "weak eyesight"
    ],
    relatedProducts: ["Sharp Vision Chewable Tablet", "Cerebrain", "NMN DUO RELEASE"],
    biologicalProcesses: [
      "light refraction", "retinal photochemistry", "tear film stability",
      "aqueous humor drainage", "visual signal transduction"
    ]
  },
  endocrine: {
    scientificTerms: [
      "hypothyroidism", "hyperthyroidism", "Hashimoto", "Graves",
      "Addison", "Cushing", "pheochromocytoma", "insulinoma",
      "growth hormone", "ACTH", "TSH", "thyroxine", "cortisol",
      "aldosterone", "parathyroid", "calcitonin", "insulin", "glucagon"
    ],
    laymanTerms: [
      "thyroid problem", "underactive thyroid", "overactive thyroid",
      "hormonal problem", "adrenal fatigue", "growth hormone",
      "hormone imbalance", "metabolic problem"
    ],
    relatedProducts: ["NMN DUO RELEASE", "Detoxilive Pro Oil Capsules", "Relivin Tea", "GymEase Tea"],
    biologicalProcesses: [
      "hormone synthesis", "hormone secretion", "feedback regulation",
      "metabolic rate regulation", "blood sugar regulation"
    ]
  }
};

/**
 * Complete BF SUMA Product Database with Scientific Profiles
 * Each product is indexed by its scientific properties, ingredients, and target body systems
 */
export interface ProductScientificProfile {
  name: string;
  category: string;
  description: string;
  benefits: string[];
  usage: string;
  keyIngredients: string[];
  price?: string;
  
  // Scientific analysis fields
  targetBodySystems: string[];
  activeCompounds: string[];
  mechanismOfAction: string[];
  contraindications: string[];
  pregnancySafe: boolean;
  childSafe: boolean;
  childAgeRange?: string;
  
  // Matching weights (how strongly this product matches each body system)
  systemRelevance: Record<string, number>; // 0-1 score for each body system
  
  // Additional scientific data
  clinicalEvidence: string[];
  dosageInstructions: string;
  safetyWarnings: string[];
}

/**
 * Complete 45+ Product Scientific Database
 * Every product is analyzed for its scientific properties and target body systems
 */
export const PRODUCT_DATABASE: ProductScientificProfile[] = [
  // ═══════════════════════════════════════════════════════════════════════════════
  // IMMUNE BOOSTERS
  // ═══════════════════════════════════════════════════════════════════════════════
  {
    name: "Quad-Reishi Capsules",
    category: "Immune Booster",
    description: "Four varieties of Reishi mushroom combined for comprehensive immune support and adaptogenic wellness.",
    benefits: ["Quad-Reishi formula for maximum potency", "Comprehensive immune support", "Adaptogenic stress management", "Promotes restful sleep", "Enhances overall vitality"],
    usage: "Take 2 capsules daily with warm water.",
    keyIngredients: ["Red Reishi", "Black Reishi", "Purple Reishi", "Wild Reishi"],
    
    targetBodySystems: ["immune", "respiratory", "metabolic", "neurological"],
    activeCompounds: ["Polysaccharides", "Triterpenes", "Beta-glucans", "Adenosine"],
    mechanismOfAction: [
      "Modulates immune response through T-cell activation",
      "Enhances natural killer cell activity",
      "Provides adaptogenic stress support",
      "Supports respiratory function",
      "Promotes healthy inflammatory response"
    ],
    contraindications: ["Blood-thinning medication", "Autoimmune conditions (consult doctor)"],
    pregnancySafe: false,
    childSafe: false,
    
    systemRelevance: {
      immune: 0.95,
      respiratory: 0.7,
      metabolic: 0.5,
      neurological: 0.4
    },
    
    clinicalEvidence: ["Ganoderma lucidum shown to modulate immune function in clinical studies", "Reishi polysaccharides demonstrate immunomodulatory effects"],
    dosageInstructions: "2 capsules daily with warm water, preferably in the morning",
    safetyWarnings: ["Consult doctor if pregnant or nursing", "Not for children under 12", "May interact with blood-thinning medication"]
  },
  {
    name: "Pure & Broken Ganoderma Spores",
    category: "Immune Booster",
    description: "Premium Ganoderma (Reishi) spore supplement with broken cell walls for maximum nutrient absorption.",
    benefits: ["Powerful immune system support", "Enhanced absorption from broken spores", "Promotes vitality and longevity", "Adaptogenic stress support", "Traditional wellness formula"],
    usage: "Take 2 capsules daily with warm water.",
    keyIngredients: ["Ganoderma Lucidum Spores", "Polysaccharides", "Triterpenes"],
    
    targetBodySystems: ["immune", "respiratory", "metabolic"],
    activeCompounds: ["Polysaccharides", "Triterpenes", "Beta-glucans", "Ergosterol"],
    mechanismOfAction: [
      "Broken spore walls enhance bioavailability",
      "Stimulates macrophage activity",
      "Enhances immune surveillance",
      "Supports respiratory health",
      "Provides antioxidant protection"
    ],
    contraindications: ["Blood-thinning medication", "Autoimmune conditions"],
    pregnancySafe: false,
    childSafe: false,
    
    systemRelevance: {
      immune: 0.95,
      respiratory: 0.65,
      metabolic: 0.45
    },
    
    clinicalEvidence: ["Broken Ganoderma spores show enhanced absorption rates", "Polysaccharides demonstrate immunomodulatory effects"],
    dosageInstructions: "2 capsules daily with warm water",
    safetyWarnings: ["Consult doctor if pregnant or nursing", "Not for children under 12"]
  },
  {
    name: "Pure & Broken Ganoderma Spores Oil",
    category: "Immune Booster",
    description: "Concentrated Ganoderma spore oil for superior immune support and overall wellness.",
    benefits: ["Highly concentrated immune support", "Superior oil-based absorption", "Promotes cellular health", "Anti-inflammatory properties", "Premium quality extract"],
    usage: "Take 1-2 capsules daily, twist off the capsule head and squeeze the oil into mouth or water.",
    keyIngredients: ["Ganoderma Spore Oil", "Triterpenes", "Polysaccharides"],
    
    targetBodySystems: ["immune", "metabolic", "respiratory"],
    activeCompounds: ["Ganoderma triterpenoids", "Polysaccharides", "Unsaturated fatty acids"],
    mechanismOfAction: [
      "Oil-based formulation enhances triterpenoid absorption",
      "Potent anti-inflammatory effects",
      "Supports immune cell membrane function",
      "Provides cellular protection"
    ],
    contraindications: ["Blood-thinning medication"],
    pregnancySafe: false,
    childSafe: false,
    
    systemRelevance: {
      immune: 0.9,
      metabolic: 0.5,
      respiratory: 0.4
    },
    
    clinicalEvidence: ["Oil extraction concentrates triterpenoids for enhanced bioactivity"],
    dosageInstructions: "1-2 capsules daily, squeeze oil into mouth",
    safetyWarnings: ["Consult doctor if pregnant or nursing"]
  },
  {
    name: "Refined Yunzhi Essence",
    category: "Immune Booster",
    description: "Refined Yunzhi (Turkey Tail) mushroom extract for advanced immune system support.",
    benefits: ["Advanced immune modulation", "Supports cellular health", "Powerful antioxidant protection", "Traditional Chinese medicine formula", "Promotes healthy immune response"],
    usage: "Take 2 capsules daily with water.",
    keyIngredients: ["Yunzhi Extract", "Polysaccharopeptide", "Beta-glucans"],
    
    targetBodySystems: ["immune", "metabolic"],
    activeCompounds: ["Polysaccharopeptide (PSP)", "Polysaccharide-K (PSK)", "Beta-glucans"],
    mechanismOfAction: [
      "Enhances T-lymphocyte function",
      "Stimulates antibody production",
      "Provides immune modulation",
      "Supports natural killer cell activity"
    ],
    contraindications: ["Immunosuppressive medication"],
    pregnancySafe: false,
    childSafe: false,
    
    systemRelevance: {
      immune: 0.9,
      metabolic: 0.4
    },
    
    clinicalEvidence: ["Yunzhi PSP/PSK shown to enhance immune function in clinical studies"],
    dosageInstructions: "2 capsules daily with water",
    safetyWarnings: ["Consult doctor if pregnant or nursing"]
  },
  {
    name: "NMN DUO RELEASE",
    category: "Immune Booster",
    description: "Advanced NMN supplement with dual-release technology for sustained cellular energy and anti-aging benefits.",
    benefits: ["Supports cellular energy production", "Anti-aging cellular support", "Dual-release technology", "Promotes healthy aging", "Enhances NAD+ levels"],
    usage: "Take 1 capsule daily with water, preferably in the morning.",
    keyIngredients: ["NMN (Nicotinamide Mononucleotide)", "Resveratrol", "Pterostilbene"],
    
    targetBodySystems: ["metabolic", "neurological", "cardiovascular", "immune", "integumentary"],
    activeCompounds: ["NMN", "Resveratrol", "Pterostilbene", "NAD+"],
    mechanismOfAction: [
      "NMN is a precursor to NAD+ essential for cellular energy",
      "Supports mitochondrial function",
      "Activates sirtuins for longevity",
      "Enhances cellular DNA repair",
      "Supports brain and heart function"
    ],
    contraindications: [],
    pregnancySafe: false,
    childSafe: false,
    
    systemRelevance: {
      metabolic: 0.9,
      neurological: 0.8,
      cardiovascular: 0.7,
      immune: 0.6,
      integumentary: 0.5
    },
    
    clinicalEvidence: ["NMN shown to boost NAD+ levels in clinical studies", "Dual-release technology provides sustained absorption"],
    dosageInstructions: "1 capsule daily in the morning",
    safetyWarnings: ["Not recommended during pregnancy or nursing", "Adults only"]
  },
  {
    name: "NMN SHARP MIND",
    category: "Immune Booster",
    description: "NMN supplement enhanced with brain-supporting nutrients for cognitive clarity and neural health.",
    benefits: ["Supports cognitive function", "Enhances mental clarity", "Promotes neural health", "NMN for cellular brain energy", "Anti-aging brain support"],
    usage: "Take 1 capsule daily with water.",
    keyIngredients: ["NMN", "Phosphatidylserine", "Bacopa Monnieri", "Omega-3 DHA"],
    
    targetBodySystems: ["neurological", "metabolic"],
    activeCompounds: ["NMN", "Phosphatidylserine", "Bacosides", "DHA"],
    mechanismOfAction: [
      "Enhances neuronal membrane integrity",
      "Supports neurotransmitter synthesis",
      "Improves cerebral blood flow",
      "Provides neuroprotection"
    ],
    contraindications: [],
    pregnancySafe: false,
    childSafe: false,
    
    systemRelevance: {
      neurological: 0.95,
      metabolic: 0.7
    },
    
    clinicalEvidence: ["Bacopa monnieri shown to enhance memory in clinical studies", "Phosphatidylserine supports cognitive function"],
    dosageInstructions: "1 capsule daily",
    safetyWarnings: ["Not recommended during pregnancy", "Adults only"]
  },
  {
    name: "4 in 1 Reishi Coffee",
    category: "Immune Booster",
    description: "Coffee blend infused with Reishi mushroom for immune support and energy.",
    benefits: ["Immune-supporting Reishi", "Natural energy from coffee", "Adaptogenic stress support", "Convenient daily wellness", "Great taste"],
    usage: "Mix 1 packet with hot water, stir well. Enjoy 1-2 cups daily.",
    keyIngredients: ["Reishi Mushroom Extract", "Coffee", "Ginseng", "Cordyceps"],
    
    targetBodySystems: ["immune", "metabolic", "neurological"],
    activeCompounds: ["Reishi polysaccharides", "Caffeine", "Ginsenosides", "Cordycepin"],
    mechanismOfAction: [
      "Combines immune support with natural energy",
      "Adaptogenic properties from Reishi",
      "Ginseng enhances mental alertness",
      "Cordyceps supports energy metabolism"
    ],
    contraindications: ["Caffeine sensitivity", "Pregnancy (limit intake)"],
    pregnancySafe: false,
    childSafe: false,
    
    systemRelevance: {
      immune: 0.7,
      metabolic: 0.6,
      neurological: 0.5
    },
    
    clinicalEvidence: ["Reishi polysaccharides demonstrate immune-modulating effects", "Ginseng shown to enhance cognitive function"],
    dosageInstructions: "1-2 cups daily",
    safetyWarnings: ["Contains caffeine", "Not for children"]
  },
  {
    name: "4 in 1 Ginseng Coffee",
    category: "Immune Booster",
    description: "Premium coffee blended with Korean Ginseng for sustained energy and immune support.",
    benefits: ["Sustained natural energy", "Supports mental clarity", "Immune-boosting ginseng", "Adaptogenic stress relief", "Convenient wellness coffee"],
    usage: "Mix 1 packet with hot water, stir well. Enjoy 1-2 cups daily.",
    keyIngredients: ["Korean Ginseng Extract", "Coffee", "Reishi", "Cordyceps"],
    
    targetBodySystems: ["metabolic", "neurological", "immune", "cardiovascular"],
    activeCompounds: ["Ginsenosides", "Caffeine", "Reishi polysaccharides", "Cordycepin"],
    mechanismOfAction: [
      "Ginseng enhances energy metabolism",
      "Improves mental alertness and focus",
      "Supports cardiovascular function",
      "Provides immune modulation"
    ],
    contraindications: ["Caffeine sensitivity", "High blood pressure (consult doctor)"],
    pregnancySafe: false,
    childSafe: false,
    
    systemRelevance: {
      metabolic: 0.8,
      neurological: 0.7,
      immune: 0.6,
      cardiovascular: 0.5
    },
    
    clinicalEvidence: ["Ginseng shown to improve energy and cognitive function", "Cordyceps supports exercise performance"],
    dosageInstructions: "1-2 cups daily",
    safetyWarnings: ["Contains caffeine", "Not for children", "Consult doctor if pregnant"]
  },
  {
    name: "4 in 1 Cordyceps Coffee",
    category: "Immune Booster",
    description: "Coffee infused with Cordyceps mushroom for athletic performance and energy.",
    benefits: ["Enhances athletic performance", "Supports respiratory health", "Natural energy boost", "Improves oxygen utilization", "Performance-enhancing formula"],
    usage: "Mix 1 packet with hot water, stir well. Enjoy before workouts or daily.",
    keyIngredients: ["Cordyceps Militaris", "Coffee", "Ginseng", "Reishi"],
    
    targetBodySystems: ["respiratory", "metabolic", "immune", "musculoskeletal"],
    activeCompounds: ["Cordycepin", "Adenosine", "Polysaccharides", "Caffeine"],
    mechanismOfAction: [
      "Enhances oxygen utilization in muscles",
      "Supports respiratory function",
      "Improves exercise performance",
      "Boosts ATP production"
    ],
    contraindications: ["Caffeine sensitivity", "Autoimmune conditions"],
    pregnancySafe: false,
    childSafe: false,
    
    systemRelevance: {
      respiratory: 0.8,
      metabolic: 0.7,
      immune: 0.5,
      musculoskeletal: 0.5
    },
    
    clinicalEvidence: ["Cordyceps shown to improve VO2 max in athletes", "Enhances cellular energy production"],
    dosageInstructions: "1 cup daily, 30-60 minutes before exercise",
    safetyWarnings: ["Contains caffeine", "Not for children"]
  },
  {
    name: "SLEEP BEAUTY Tablet",
    category: "Immune Booster",
    description: "Natural sleep support supplement combined with beauty nutrients.",
    benefits: ["Promotes restful sleep", "Supports beauty sleep recovery", "Natural relaxation formula", "Enhances skin regeneration", "Non-habit forming"],
    usage: "Take 1-2 tablets 30 minutes before bedtime.",
    keyIngredients: ["Melatonin", "GABA", "L-Theanine", "Collagen", "Vitamin E"],
    
    targetBodySystems: ["neurological", "integumentary", "endocrine"],
    activeCompounds: ["Melatonin", "GABA", "L-Theanine", "Collagen peptides"],
    mechanismOfAction: [
      "Melatonin regulates circadian rhythm",
      "GABA promotes neural relaxation",
      "L-Theanine reduces anxiety",
      "Collagen supports skin repair during sleep"
    ],
    contraindications: ["Sedatives", "Alcohol"],
    pregnancySafe: false,
    childSafe: false,
    
    systemRelevance: {
      neurological: 0.9,
      integumentary: 0.7,
      endocrine: 0.5
    },
    
    clinicalEvidence: ["Melatonin clinically proven to improve sleep quality", "L-Theanine reduces stress and promotes relaxation"],
    dosageInstructions: "1-2 tablets 30 minutes before bedtime",
    safetyWarnings: ["Do not drive after taking", "Not for children", "Consult doctor if pregnant"]
  },
  {
    name: "GymEffect Capsules",
    category: "Immune Booster",
    description: "Performance and energy supplement for active lifestyles.",
    benefits: ["Enhances athletic performance", "Boosts energy and stamina", "Supports muscle recovery"],
    usage: "Take as directed on the packaging.",
    keyIngredients: ["Performance blend", "Amino acids", "B-vitamins"],
    
    targetBodySystems: ["musculoskeletal", "metabolic", "cardiovascular"],
    activeCompounds: ["Amino acids", "B-vitamins", "Electrolytes"],
    mechanismOfAction: [
      "Enhances muscle energy production",
      "Supports exercise performance",
      "Promotes muscle recovery",
      "Provides electrolyte balance"
    ],
    contraindications: ["Heart conditions (consult doctor)"],
    pregnancySafe: false,
    childSafe: false,
    
    systemRelevance: {
      musculoskeletal: 0.85,
      metabolic: 0.7,
      cardiovascular: 0.5
    },
    
    clinicalEvidence: ["Amino acids support muscle protein synthesis", "B-vitamins essential for energy metabolism"],
    dosageInstructions: "As directed on packaging",
    safetyWarnings: ["Not for children", "Consult doctor if pregnant"]
  },

  // ═══════════════════════════════════════════════════════════════════════════════
  // BONE & JOINT
  // ═══════════════════════════════════════════════════════════════════════════════
  {
    name: "ArthroXtra Tablets",
    category: "Sport Fit",
    description: "Advanced joint health formula with Glucosamine, Chondroitin, and MSM.",
    benefits: ["Supports joint flexibility", "Promotes comfortable movement", "Maintains healthy cartilage", "Anti-inflammatory support", "For active lifestyles"],
    usage: "Take 2 tablets daily with water, preferably with meals.",
    keyIngredients: ["Glucosamine Sulfate", "Chondroitin Sulfate", "MSM", "Hyaluronic Acid"],
    
    targetBodySystems: ["musculoskeletal"],
    activeCompounds: ["Glucosamine", "Chondroitin", "MSM", "Hyaluronic Acid"],
    mechanismOfAction: [
      "Glucosamine supports cartilage synthesis",
      "Chondroitin inhibits cartilage-degrading enzymes",
      "MSM provides anti-inflammatory support",
      "Hyaluronic acid lubricates joints"
    ],
    contraindications: ["Shellfish allergy (glucosamine source)"],
    pregnancySafe: false,
    childSafe: false,
    
    systemRelevance: {
      musculoskeletal: 0.95
    },
    
    clinicalEvidence: ["Glucosamine shown to reduce joint pain in osteoarthritis", "MSM demonstrates anti-inflammatory effects"],
    dosageInstructions: "2 tablets twice daily with meals",
    safetyWarnings: ["Not for children", "Consult doctor if pregnant", "Avoid if shellfish allergic"]
  },
  {
    name: "ZaminoCal Plus Capsules",
    category: "Sport Fit",
    description: "Premium calcium and mineral supplement for bone density and strength.",
    benefits: ["Strengthens bone density", "Supports calcium absorption", "Promotes skeletal health", "Essential mineral formula", "For strong bones at every age"],
    usage: "Take 2 capsules daily with water and food.",
    keyIngredients: ["Calcium Citrate", "Vitamin D3", "Magnesium", "Zinc", "Manganese"],
    
    targetBodySystems: ["musculoskeletal"],
    activeCompounds: ["Calcium", "Vitamin D3", "Magnesium", "Zinc"],
    mechanismOfAction: [
      "Calcium provides essential bone mineral",
      "Vitamin D3 enhances calcium absorption",
      "Magnesium supports bone matrix formation",
      "Zinc promotes bone cell function"
    ],
    contraindications: ["Kidney stones (high calcium)"],
    pregnancySafe: true,
    childSafe: false,
    
    systemRelevance: {
      musculoskeletal: 0.9
    },
    
    clinicalEvidence: ["Calcium and Vitamin D supplementation proven to maintain bone density"],
    dosageInstructions: "2 capsules daily with food",
    safetyWarnings: ["Consult doctor if pregnant", "Not for children under 12"]
  },
  {
    name: "Femicalcium D3 Tablet",
    category: "Women's Beauty",
    description: "Calcium and Vitamin D3 supplement for women's bone health.",
    benefits: ["Supports bone density", "Enhances calcium absorption with D3", "Promotes healthy teeth", "Women's bone health formula"],
    usage: "Take 1-2 tablets daily with water.",
    keyIngredients: ["Calcium Carbonate", "Vitamin D3", "Magnesium"],
    
    targetBodySystems: ["musculoskeletal", "reproductive"],
    activeCompounds: ["Calcium", "Vitamin D3", "Magnesium"],
    mechanismOfAction: [
      "Provides calcium for bone maintenance",
      "Vitamin D3 enhances intestinal calcium absorption",
      "Supports women's skeletal health"
    ],
    contraindications: ["Kidney problems", "High blood calcium"],
    pregnancySafe: true,
    childSafe: false,
    
    systemRelevance: {
      musculoskeletal: 0.85,
      reproductive: 0.3
    },
    
    clinicalEvidence: ["Calcium + D3 shown to reduce osteoporosis risk in women"],
    dosageInstructions: "1-2 tablets daily with food",
    safetyWarnings: ["Consult doctor if pregnant or nursing"]
  },

  // ═══════════════════════════════════════════════════════════════════════════════
  // HEART & BRAIN
  // ═══════════════════════════════════════════════════════════════════════════════
  {
    name: "MicrO2 Cycle Tablets",
    category: "Heart & Brain",
    description: "Maintains proper heart function and blood circulation.",
    benefits: ["Maintains heart function", "Improves blood circulation", "Maintains oxygen delivery", "Balances cholesterol", "Prevents blood clotting"],
    usage: "Take as directed on the packaging.",
    keyIngredients: ["CoQ10", "Omega-3", "Garlic Extract", "Hawthorn"],
    
    targetBodySystems: ["cardiovascular"],
    activeCompounds: ["Coenzyme Q10", "Omega-3 fatty acids", "Allicin", "Flavonoids"],
    mechanismOfAction: [
      "CoQ10 supports mitochondrial energy in heart cells",
      "Omega-3 reduces triglycerides and inflammation",
      "Garlic supports healthy blood pressure",
      "Hawthorn improves coronary blood flow"
    ],
    contraindications: ["Blood-thinning medication"],
    pregnancySafe: false,
    childSafe: false,
    
    systemRelevance: {
      cardiovascular: 0.95
    },
    
    clinicalEvidence: ["CoQ10 shown to improve heart function", "Omega-3 reduces cardiovascular risk"],
    dosageInstructions: "As directed on packaging",
    safetyWarnings: ["Consult doctor if pregnant", "May interact with blood thinners"]
  },
  {
    name: "Cerebrain",
    category: "Heart & Brain",
    description: "Promotes oxygen delivery to brain cells and enhances blood circulation.",
    benefits: ["Promotes oxygen to brain cells", "Enhances brain blood circulation", "Reduces memory loss", "Improves nervous system function", "Relaxes coronary artery"],
    usage: "Take as directed on the packaging.",
    keyIngredients: ["Brain-supporting nutrients", "Ginkgo Biloba", "Phosphatidylserine"],
    
    targetBodySystems: ["neurological", "cardiovascular"],
    activeCompounds: ["Ginkgo flavonoids", "Phosphatidylserine", "Acetyl-L-carnitine"],
    mechanismOfAction: [
      "Ginkgo improves cerebral blood flow",
      "Phosphatidylserine supports neuronal membranes",
      "Enhances neurotransmitter function",
      "Provides neuroprotection"
    ],
    contraindications: ["Blood-thinning medication (Ginkgo)"],
    pregnancySafe: false,
    childSafe: false,
    
    systemRelevance: {
      neurological: 0.9,
      cardiovascular: 0.6
    },
    
    clinicalEvidence: ["Ginkgo biloba shown to improve cognitive function", "Phosphatidylserine supports memory"],
    dosageInstructions: "As directed on packaging",
    safetyWarnings: ["Consult doctor if pregnant", "May interact with blood thinners"]
  },

  // ═══════════════════════════════════════════════════════════════════════════════
  // DIGESTIVE HEALTH
  // ═══════════════════════════════════════════════════════════════════════════════
  {
    name: "Probio 3+",
    category: "Suma Fit",
    description: "Advanced probiotic supplement with 3+ beneficial strains.",
    benefits: ["Supports digestive health", "Promotes healthy gut flora", "Enhances immune function", "Reduces bloating", "Multi-strain probiotic formula"],
    usage: "Take 1 capsule daily, preferably on an empty stomach.",
    keyIngredients: ["Lactobacillus Acidophilus", "Bifidobacterium Lactis", "Lactobacillus Plantarum"],
    
    targetBodySystems: ["gastrointestinal", "immune"],
    activeCompounds: ["Live probiotic cultures", "Lactic acid bacteria", "Bifidobacteria"],
    mechanismOfAction: [
      "Restores healthy gut microbiome",
      "Competes with pathogenic bacteria",
      "Produces beneficial metabolites",
      "Enhances gut barrier function"
    ],
    contraindications: ["Antibiotics (take 2 hours apart)"],
    pregnancySafe: true,
    childSafe: false,
    
    systemRelevance: {
      gastrointestinal: 0.9,
      immune: 0.7
    },
    
    clinicalEvidence: ["Probiotics clinically proven to support digestive health", "Multi-strain formulations show enhanced benefits"],
    dosageInstructions: "1 capsule daily on empty stomach",
    safetyWarnings: ["Take 2 hours apart from antibiotics"]
  },
  {
    name: "ConstiRelax Solution",
    category: "ELEMENTS",
    description: "Natural digestive relief solution for occasional constipation.",
    benefits: ["Relieves occasional constipation", "Supports digestive regularity", "Gentle natural formula", "Promotes gut comfort", "Fast-acting relief"],
    usage: "Take 1-2 capsules before bedtime with water.",
    keyIngredients: ["Senna Leaf Extract", "Psyllium Husk", "Aloe Vera", "Fennel"],
    
    targetBodySystems: ["gastrointestinal"],
    activeCompounds: ["Sennosides", "Psyllium fiber", "Aloe emodin", "Anethole"],
    mechanismOfAction: [
      "Senna stimulates intestinal motility",
      "Psyllium adds bulk to stool",
      "Aloe vera has mild laxative effect",
      "Fennel reduces intestinal spasms"
    ],
    contraindications: ["Pregnancy", "Chronic constipation (consult doctor)"],
    pregnancySafe: false,
    childSafe: false,
    
    systemRelevance: {
      gastrointestinal: 0.95
    },
    
    clinicalEvidence: ["Senna clinically proven effective for constipation", "Psyllium improves stool consistency"],
    dosageInstructions: "1-2 capsules before bedtime",
    safetyWarnings: ["Not recommended during pregnancy", "Stop if diarrhea occurs"]
  },
  {
    name: "Veggie Veggie",
    category: "Suma Fit",
    description: "Plant-based nutritional supplement packed with vegetable extracts.",
    benefits: ["Concentrated vegetable nutrition", "Supports daily greens intake", "Rich in phytonutrients", "Plant-based formula", "Convenient vegetable supplement"],
    usage: "Mix 1 scoop with water or your favorite smoothie daily.",
    keyIngredients: ["Spirulina", "Chlorella", "Wheatgrass", "Barley Grass", "Broccoli Extract"],
    
    targetBodySystems: ["gastrointestinal", "metabolic", "immune"],
    activeCompounds: ["Chlorophyll", "Phytonutrients", "Fiber", "Vitamins", "Minerals"],
    mechanismOfAction: [
      "Provides concentrated phytonutrients",
      "Supports detoxification pathways",
      "Enhances nutritional intake",
      "Promotes healthy digestion"
    ],
    contraindications: [],
    pregnancySafe: true,
    childSafe: true,
    
    systemRelevance: {
      gastrointestinal: 0.7,
      metabolic: 0.6,
      immune: 0.5
    },
    
    clinicalEvidence: ["Spirulina rich in protein and nutrients", "Chlorella supports detoxification"],
    dosageInstructions: "1 scoop daily mixed with water or smoothie",
    safetyWarnings: ["Generally well tolerated"]
  },
  {
    name: "Detoxilive Pro Oil Capsules",
    category: "Suma Living",
    description: "Liver protection and detoxification supplement.",
    benefits: ["Protects liver and improves function", "Combats fatty liver", "Improves brain function", "Promotes cardiovascular health", "Detoxifies system"],
    usage: "Take 1-2 sachets daily in the morning before breakfast.",
    keyIngredients: ["Liver-supporting herbs", "Milk Thistle", "Artichoke", "Dandelion"],
    
    targetBodySystems: ["gastrointestinal", "metabolic", "cardiovascular"],
    activeCompounds: ["Silymarin", "Cynarin", "Taraxacin", "Flavonoids"],
    mechanismOfAction: [
      "Milk thistle protects liver cells (hepatoprotective)",
      "Enhances liver detoxification enzymes",
      "Supports bile production",
      "Provides antioxidant protection to liver"
    ],
    contraindications: ["Liver disease (consult doctor)"],
    pregnancySafe: false,
    childSafe: false,
    
    systemRelevance: {
      gastrointestinal: 0.9,
      metabolic: 0.7,
      cardiovascular: 0.5
    },
    
    clinicalEvidence: ["Milk thistle shown to protect liver cells", "Artichoke supports bile production"],
    dosageInstructions: "1-2 sachets daily before breakfast",
    safetyWarnings: ["Not recommended during pregnancy", "Consult doctor if you have liver condition"]
  },
  {
    name: "Relivin Tea",
    category: "Stress & Sleep",
    description: "Relaxing herbal tea for stress relief and blood pressure.",
    benefits: ["Relieves stress", "Lowers blood pressure", "Relieves anxiety", "Maintains normal pulse rate", "Caffeine free"],
    usage: "Brew and drink as tea, 1-2 cups daily.",
    keyIngredients: ["1000% Natural herbs", "Passionflower", "Valerian", "Chamomile"],
    
    targetBodySystems: ["neurological", "cardiovascular", "endocrine"],
    activeCompounds: ["Flavonoids", "Valerenic acid", "Apigenin", "Passiflorine"],
    mechanismOfAction: [
      "Modulates GABA receptors for relaxation",
      "Reduces cortisol and stress hormones",
      "Supports healthy blood pressure",
      "Promotes calm without drowsiness"
    ],
    contraindications: ["Sedatives", "Blood pressure medication"],
    pregnancySafe: false,
    childSafe: false,
    
    systemRelevance: {
      neurological: 0.85,
      cardiovascular: 0.6,
      endocrine: 0.5
    },
    
    clinicalEvidence: ["Passionflower shown to reduce anxiety", "Valerian promotes relaxation"],
    dosageInstructions: "1-2 cups daily, steep 5-7 minutes",
    safetyWarnings: ["Consult doctor if pregnant", "May interact with sedatives"]
  },

  // ═══════════════════════════════════════════════════════════════════════════════
  // WOMEN'S HEALTH
  // ═══════════════════════════════════════════════════════════════════════════════
  {
    name: "Feminergy Capsules",
    category: "Women's Beauty",
    description: "Premium women's energy and vitality supplement.",
    benefits: ["Supports feminine energy and vitality", "Promotes hormonal balance", "Enhances daily wellness", "Supports reproductive health", "Natural ingredient formula"],
    usage: "Take 2 capsules daily with water, preferably with meals.",
    keyIngredients: ["Feminine Blend", "Vitamin B6", "Iron", "Folic Acid"],
    
    targetBodySystems: ["reproductive", "metabolic", "musculoskeletal"],
    activeCompounds: ["Vitamin B6", "Iron", "Folic Acid", "Herbal extracts"],
    mechanismOfAction: [
      "Supports hormonal balance",
      "Provides essential nutrients for women's health",
      "Enhances energy production",
      "Supports reproductive function"
    ],
    contraindications: [],
    pregnancySafe: false,
    childSafe: false,
    
    systemRelevance: {
      reproductive: 0.85,
      metabolic: 0.6,
      musculoskeletal: 0.3
    },
    
    clinicalEvidence: ["Iron supplementation prevents anemia in women", "Folic acid essential for reproductive health"],
    dosageInstructions: "2 capsules daily with meals",
    safetyWarnings: ["Not recommended during pregnancy or nursing"]
  },
  {
    name: "YouthEver",
    category: "Women's Beauty",
    description: "Anti-aging beauty supplement for youthful skin and radiance.",
    benefits: ["Promotes youthful skin", "Supports skin elasticity", "Enhances natural radiance", "Anti-aging antioxidant support", "Beauty from within formula"],
    usage: "Take 2 capsules daily with water.",
    keyIngredients: ["Collagen", "Glutathione", "Vitamin C", "Grape Seed Extract"],
    
    targetBodySystems: ["integumentary", "metabolic"],
    activeCompounds: ["Collagen peptides", "Glutathione", "Ascorbic acid", "Proanthocyanidins"],
    mechanismOfAction: [
      "Collagen supports skin structure and elasticity",
      "Glutathione provides antioxidant protection",
      "Vitamin C enhances collagen synthesis",
      "Grape seed extract protects against UV damage"
    ],
    contraindications: [],
    pregnancySafe: false,
    childSafe: false,
    
    systemRelevance: {
      integumentary: 0.95,
      metabolic: 0.5
    },
    
    clinicalEvidence: ["Collagen supplementation shown to improve skin elasticity", "Glutathione brightens skin tone"],
    dosageInstructions: "2 capsules daily with water",
    safetyWarnings: ["Consult doctor if pregnant"]
  },
  {
    name: "FemiCare Feminine Cleanser",
    category: "Women's Beauty",
    description: "Gentle feminine cleanser for natural pH balance.",
    benefits: ["Maintains natural pH balance", "Gentle intimate hygiene", "Supports feminine freshness", "Dermatologically tested", "Natural botanical formula"],
    usage: "For external use only. Apply to clean hands and gently cleanse.",
    keyIngredients: ["Tea Tree Oil", "Aloe Vera", "Lactic Acid", "Natural Botanicals"],
    
    targetBodySystems: ["reproductive"],
    activeCompounds: ["Lactic acid", "Tea tree oil", "Aloe polysaccharides"],
    mechanismOfAction: [
      "Lactic acid maintains vaginal pH",
      "Tea tree oil provides antimicrobial protection",
      "Aloe vera soothes and moisturizes"
    ],
    contraindications: [],
    pregnancySafe: true,
    childSafe: false,
    
    systemRelevance: {
      reproductive: 0.9
    },
    
    clinicalEvidence: ["Lactic acid maintains healthy vaginal pH"],
    dosageInstructions: "For external use only",
    safetyWarnings: ["External use only", "Discontinue if irritation occurs"]
  },
  {
    name: "Femibiotics",
    category: "Women's Beauty",
    description: "Probiotic supplement for women's digestive and feminine health.",
    benefits: ["Supports feminine flora balance", "Promotes digestive health", "Enhances immune function", "Maintains natural pH", "Women-specific probiotic strains"],
    usage: "Take 1 capsule daily, preferably on an empty stomach.",
    keyIngredients: ["Lactobacillus Acidophilus", "Lactobacillus Rhamnosus", "Bifidobacterium"],
    
    targetBodySystems: ["reproductive", "gastrointestinal", "immune"],
    activeCompounds: ["Lactobacillus", "Bifidobacterium", "Lactic acid"],
    mechanismOfAction: [
      "Restores healthy vaginal flora",
      "Competes with pathogenic bacteria",
      "Produces lactic acid to maintain pH",
      "Supports digestive and immune health"
    ],
    contraindications: [],
    pregnancySafe: true,
    childSafe: false,
    
    systemRelevance: {
      reproductive: 0.85,
      gastrointestinal: 0.7,
      immune: 0.6
    },
    
    clinicalEvidence: ["Lactobacillus strains shown to maintain vaginal health"],
    dosageInstructions: "1 capsule daily",
    safetyWarnings: ["Generally well tolerated"]
  },
  {
    name: "FemiVitamins Tablet",
    category: "Women's Beauty",
    description: "Complete multivitamin for women's unique nutritional needs.",
    benefits: ["Complete women's nutrition", "Supports energy and vitality", "Promotes healthy hair and nails", "Essential vitamins and minerals", "Life-stage appropriate formula"],
    usage: "Take 1 tablet daily with water and food.",
    keyIngredients: ["Vitamin A", "Vitamin C", "Vitamin D3", "Iron", "Folic Acid", "Biotin"],
    
    targetBodySystems: ["metabolic", "reproductive", "integumentary"],
    activeCompounds: ["Multiple vitamins", "Minerals", "Biotin"],
    mechanismOfAction: [
      "Provides comprehensive nutritional support",
      "Fills nutritional gaps in women's diet",
      "Supports energy metabolism",
      "Promotes healthy hair, skin, and nails"
    ],
    contraindications: [],
    pregnancySafe: false,
    childSafe: false,
    
    systemRelevance: {
      metabolic: 0.8,
      reproductive: 0.6,
      integumentary: 0.5
    },
    
    clinicalEvidence: ["Multivitamin supplementation fills nutritional gaps"],
    dosageInstructions: "1 tablet daily with food",
    safetyWarnings: ["Consult doctor if pregnant"]
  },

  // ═══════════════════════════════════════════════════════════════════════════════
  // MEN'S HEALTH
  // ═══════════════════════════════════════════════════════════════════════════════
  {
    name: "ProstatRelax Capsules",
    category: "Men's Health",
    description: "Natural prostate health supplement for men.",
    benefits: ["Supports prostate health", "Promotes urinary comfort", "Natural botanical formula", "For men's wellness", "Saw Palmetto based formula"],
    usage: "Take 2 capsules daily with water, preferably with meals.",
    keyIngredients: ["Saw Palmetto Extract", "Beta-Sitosterol", "Zinc", "Lycopene"],
    
    targetBodySystems: ["genitourinary"],
    activeCompounds: ["Saw Palmetto fatty acids", "Beta-sitosterol", "Zinc", "Lycopene"],
    mechanismOfAction: [
      "Saw Palmetto inhibits 5-alpha reductase",
      "Reduces DHT formation in prostate",
      "Supports healthy prostate size",
      "Promotes urinary flow"
    ],
    contraindications: [],
    pregnancySafe: false,
    childSafe: false,
    
    systemRelevance: {
      genitourinary: 0.95
    },
    
    clinicalEvidence: ["Saw Palmetto shown to improve urinary symptoms in BPH"],
    dosageInstructions: "2 capsules daily with meals",
    safetyWarnings: ["Consult doctor if pregnant", "Adults only"]
  },
  {
    name: "Xpower Man Plus Capsules",
    category: "Men's Health",
    description: "Comprehensive men's vitality supplement for energy and stamina.",
    benefits: ["Enhances male vitality", "Supports energy and stamina", "Promotes testosterone balance", "For peak masculine performance", "Natural vigor formula"],
    usage: "Take 2 capsules daily with water.",
    keyIngredients: ["Korean Red Ginseng", "Tongkat Ali", "Zinc", "Vitamin B12", "Tribulus Terrestris"],
    
    targetBodySystems: ["genitourinary", "metabolic", "musculoskeletal"],
    activeCompounds: ["Ginsenosides", "Eurycomanone", "Zinc", "Tribulus saponins"],
    mechanismOfAction: [
      "Ginseng enhances energy and vitality",
      "Tongkat Ali supports testosterone production",
      "Zinc essential for male reproductive health",
      "Tribulus supports hormonal balance"
    ],
    contraindications: ["Hormone-sensitive conditions"],
    pregnancySafe: false,
    childSafe: false,
    
    systemRelevance: {
      genitourinary: 0.85,
      metabolic: 0.7,
      musculoskeletal: 0.5
    },
    
    clinicalEvidence: ["Ginseng shown to improve energy and sexual function", "Tongkat Ali supports testosterone levels"],
    dosageInstructions: "2 capsules daily",
    safetyWarnings: ["Consult doctor if pregnant", "Adults only"]
  },
  {
    name: "Xpower Man Coffee",
    category: "Men's Health",
    description: "Coffee-based men's vitality supplement.",
    benefits: ["Relieves fatigue", "Boosts sex drive", "Improves sexual performance", "Boosts sperm count", "Promotes hard erections", "Contains Epimedium"],
    usage: "Take as directed on the packaging.",
    keyIngredients: ["Epimedium", "Herbal blend", "Coffee"],
    
    targetBodySystems: ["genitourinary", "metabolic", "neurological"],
    activeCompounds: ["Icariin", "Caffeine", "Herbal extracts"],
    mechanismOfAction: [
      "Epimedium (Horny Goat Weed) enhances blood flow",
      "Supports nitric oxide production",
      "Boosts energy and alertness",
      "Supports reproductive health"
    ],
    contraindications: ["Caffeine sensitivity", "Heart conditions"],
    pregnancySafe: false,
    childSafe: false,
    
    systemRelevance: {
      genitourinary: 0.8,
      metabolic: 0.6,
      neurological: 0.4
    },
    
    clinicalEvidence: ["Epimedium shown to improve erectile function"],
    dosageInstructions: "As directed on packaging",
    safetyWarnings: ["Contains caffeine", "Not for children"]
  },

  // ═══════════════════════════════════════════════════════════════════════════════
  // WEIGHT MANAGEMENT
  // ═══════════════════════════════════════════════════════════════════════════════
  {
    name: "Ez-Xlim Tablets",
    category: "Suma Fit",
    description: "Weight management supplement that reduces fat and sugar absorption.",
    benefits: ["Reduces fat absorption", "Accelerates fat burning", "Reduces sugar absorption", "Blocks starch decomposition", "Prevents fat storage", "Lowers blood sugar"],
    usage: "Take 2 tablets daily with water, 30 minutes before meals.",
    keyIngredients: ["Garcinia Cambogia", "Green Tea Extract", "Chromium", "Forskolin"],
    
    targetBodySystems: ["metabolic", "gastrointestinal"],
    activeCompounds: ["HCA (Hydroxycitric Acid)", "EGCG", "Chromium", "Forskolin"],
    mechanismOfAction: [
      "HCA inhibits citrate lyase (fat synthesis enzyme)",
      "EGCG boosts metabolism",
      "Chromium improves insulin sensitivity",
      "Forskolin activates lipase"
    ],
    contraindications: ["Diabetes medication (blood sugar effects)"],
    pregnancySafe: false,
    childSafe: false,
    
    systemRelevance: {
      metabolic: 0.9,
      gastrointestinal: 0.5
    },
    
    clinicalEvidence: ["Garcinia cambogia shown to reduce fat accumulation", "Green tea extract boosts metabolism"],
    dosageInstructions: "2 tablets 30 minutes before meals",
    safetyWarnings: ["Consult doctor if pregnant", "Not for children"]
  },
  {
    name: "Elements",
    category: "Suma Fit",
    description: "Low calorie, high nutritional value meal replacement.",
    benefits: ["Low calories, high nutrition", "Accelerates fat burning", "Improves metabolism", "Self-cleaning properties", "Lowers cholesterol"],
    usage: "Use as directed on the packaging.",
    keyIngredients: ["Meal replacement blend", "Protein", "Fiber", "Vitamins"],
    
    targetBodySystems: ["metabolic", "gastrointestinal"],
    activeCompounds: ["Protein", "Dietary fiber", "Essential vitamins"],
    mechanismOfAction: [
      "Provides nutrition with reduced calories",
      "Enhances satiety and reduces hunger",
      "Supports metabolic rate",
      "Provides essential nutrients during weight management"
    ],
    contraindications: [],
    pregnancySafe: false,
    childSafe: false,
    
    systemRelevance: {
      metabolic: 0.85,
      gastrointestinal: 0.5
    },
    
    clinicalEvidence: ["Meal replacement shown to support weight management"],
    dosageInstructions: "As directed on packaging",
    safetyWarnings: ["Consult doctor if pregnant"]
  },

  // ═══════════════════════════════════════════════════════════════════════════════
  // PERSONAL CARE
  // ═══════════════════════════════════════════════════════════════════════════════
  {
    name: "Anatic Herbal Essence Soap",
    category: "Suma Living",
    description: "Herbal soap with wild honey, green tea, and olive oil.",
    benefits: ["Nourishes and moisturizes skin", "Gets rid of acne and pimples", "Removes dead skin cells", "Relieves itching"],
    usage: "Use as regular soap.",
    keyIngredients: ["Wild Honey", "Green Tea", "Olive Oil", "Sandal Wood"],
    
    targetBodySystems: ["integumentary"],
    activeCompounds: ["Honey enzymes", "Green tea catechins", "Oleic acid", "Sandalwood oil"],
    mechanismOfAction: [
      "Honey provides antimicrobial and moisturizing properties",
      "Green tea antioxidants protect skin",
      "Olive oil nourishes and moisturizes",
      "Sandalwood soothes skin irritation"
    ],
    contraindications: ["Honey allergy"],
    pregnancySafe: true,
    childSafe: true,
    
    systemRelevance: {
      integumentary: 0.9
    },
    
    clinicalEvidence: ["Honey shown to have wound-healing properties", "Green tea protects against UV damage"],
    dosageInstructions: "Use as regular soap",
    safetyWarnings: ["For external use only"]
  },
  {
    name: "Derma-Repair Moisture Lock",
    category: "Suma Living",
    description: "8-hour lasting herbal nourishment for skin.",
    benefits: ["8-hour lasting nourishment", "7 plant essences", "Cell activation", "Promotes youthful radiant skin"],
    usage: "Apply to skin as needed.",
    keyIngredients: ["7 Plant Essences", "Vitamin E", "Hyaluronic Acid"],
    
    targetBodySystems: ["integumentary"],
    activeCompounds: ["Plant extracts", "Tocopherol", "Hyaluronic acid"],
    mechanismOfAction: [
      "Provides deep skin hydration",
      "Supports skin barrier function",
      "Promotes cell regeneration",
      "Protects against environmental damage"
    ],
    contraindications: [],
    pregnancySafe: true,
    childSafe: true,
    
    systemRelevance: {
      integumentary: 0.9
    },
    
    clinicalEvidence: ["Hyaluronic acid shown to improve skin hydration"],
    dosageInstructions: "Apply to skin as needed",
    safetyWarnings: ["For external use only"]
  },

  // ═══════════════════════════════════════════════════════════════════════════════
  // CHILDREN'S HEALTH
  // ═══════════════════════════════════════════════════════════════════════════════
  {
    name: "Dr Cow Smart Gummies",
    category: "Smart Kids",
    description: "Children's health supplement gummies.",
    benefits: ["Prevents asthmatic symptoms", "Powers up brain function", "Improves eyesight", "Prevents memory loss", "Improves immunity"],
    usage: "As directed for children.",
    keyIngredients: ["Children's health blend", "Vitamins", "Minerals"],
    
    targetBodySystems: ["pediatric", "neurological", "ocular", "immune"],
    activeCompounds: ["Vitamins", "Minerals", "DHA"],
    mechanismOfAction: [
      "Provides essential nutrients for growth",
      "Supports brain development",
      "Enhances immune function",
      "Promotes eye health"
    ],
    contraindications: [],
    pregnancySafe: false,
    childSafe: true,
    childAgeRange: "Ages 3+",
    
    systemRelevance: {
      pediatric: 0.9,
      neurological: 0.7,
      ocular: 0.6,
      immune: 0.6
    },
    
    clinicalEvidence: ["DHA supports brain development in children"],
    dosageInstructions: "As directed for children",
    safetyWarnings: ["For children ages 3 and above", "Supervise while eating"]
  },
  {
    name: "Dr Cow Calcium Milk Candy",
    category: "Smart Kids",
    description: "Calcium supplement candy for children.",
    benefits: ["Strengthens bones and muscles", "Improves appetite", "Promotes tooth growth", "Increases resistance", "Relieves malnutrition symptoms"],
    usage: "As directed for children.",
    keyIngredients: ["Calcium", "Protein", "Vitamins"],
    
    targetBodySystems: ["musculoskeletal", "pediatric"],
    activeCompounds: ["Calcium", "Protein", "Vitamin D"],
    mechanismOfAction: [
      "Provides calcium for bone development",
      "Supports muscle growth",
      "Enhances appetite and nutrition",
      "Promotes dental health"
    ],
    contraindications: [],
    pregnancySafe: false,
    childSafe: true,
    childAgeRange: "Ages 3+",
    
    systemRelevance: {
      musculoskeletal: 0.8,
      pediatric: 0.85
    },
    
    clinicalEvidence: ["Calcium essential for children's bone development"],
    dosageInstructions: "As directed for children",
    safetyWarnings: ["For children ages 3 and above"]
  },
  {
    name: "Sharp Vision Chewable Tablet",
    category: "Smart Kids",
    description: "Eye health supplement chewable tablet.",
    benefits: ["Supports eye health", "Promotes clear vision", "Contains lutein and zeaxanthin", "Chewable format for easy intake"],
    usage: "Chew thoroughly before swallowing.",
    keyIngredients: ["Lutein", "Zeaxanthin", "Vitamin A", "Blueberry Extract"],
    
    targetBodySystems: ["ocular"],
    activeCompounds: ["Lutein", "Zeaxanthin", "Beta-carotene", "Anthocyanins"],
    mechanismOfAction: [
      "Lutein protects macula from light damage",
      "Zeaxanthin filters harmful blue light",
      "Vitamin A supports retinal function",
      "Anthocyanins improve blood flow to eyes"
    ],
    contraindications: [],
    pregnancySafe: false,
    childSafe: true,
    childAgeRange: "Ages 4+",
    
    systemRelevance: {
      ocular: 0.95
    },
    
    clinicalEvidence: ["Lutein and zeaxanthin shown to protect against macular degeneration"],
    dosageInstructions: "1 tablet daily, chew thoroughly",
    safetyWarnings: ["Consult doctor for children under 4"]
  },
  {
    name: "Vitamin C Chewable Tablet",
    category: "Smart Kids",
    description: "Vitamin C supplement for immune support.",
    benefits: ["Boosts immune system", "Supports collagen production", "Antioxidant protection", "Enhances iron absorption"],
    usage: "Chew 1 tablet daily.",
    keyIngredients: ["Ascorbic Acid", "Rose Hips", "Citrus Bioflavonoids"],
    
    targetBodySystems: ["immune", "integumentary"],
    activeCompounds: ["Ascorbic acid", "Bioflavonoids"],
    mechanismOfAction: [
      "Enhances immune cell function",
      "Supports collagen synthesis",
      "Provides antioxidant protection",
      "Enhances non-heme iron absorption"
    ],
    contraindications: ["Kidney stones (high dose)"],
    pregnancySafe: false,
    childSafe: true,
    childAgeRange: "Ages 2+",
    
    systemRelevance: {
      immune: 0.85,
      integumentary: 0.5
    },
    
    clinicalEvidence: ["Vitamin C shown to reduce duration of colds", "Essential for immune function"],
    dosageInstructions: "1 tablet daily, chew",
    safetyWarnings: ["Not recommended above 2000mg daily for adults"]
  },
  {
    name: "Calcium & Vitamin D3 Milk Tablet",
    category: "Smart Kids",
    description: "Calcium and Vitamin D3 supplement for children's bone development.",
    benefits: ["Supports bone growth", "Enhances calcium absorption", "Promotes dental health", "Milk-flavored for kids"],
    usage: "Chew 1-2 tablets daily.",
    keyIngredients: ["Calcium", "Vitamin D3", "Milk powder"],
    
    targetBodySystems: ["musculoskeletal", "pediatric"],
    activeCompounds: ["Calcium", "Cholecalciferol"],
    mechanismOfAction: [
      "Provides calcium for bone mineralization",
      "Vitamin D3 enhances calcium absorption",
      "Supports healthy bone development"
    ],
    contraindications: [],
    pregnancySafe: false,
    childSafe: true,
    childAgeRange: "Ages 2+",
    
    systemRelevance: {
      musculoskeletal: 0.85,
      pediatric: 0.8
    },
    
    clinicalEvidence: ["Calcium + D3 proven to support bone health in children"],
    dosageInstructions: "1-2 tablets daily, chew",
    safetyWarnings: ["Generally well tolerated"]
  },

  // ═══════════════════════════════════════════════════════════════════════════════
  // ADDITIONAL PRODUCTS
  // ═══════════════════════════════════════════════════════════════════════════════
  {
    name: "COOLROLL",
    category: "Suma Living",
    description: "Herbal cooling relief roll-on for headaches and muscle tension.",
    benefits: ["Cooling pain relief", "Portable roll-on application", "Natural herbal formula", "Relieves headaches and tension", "Soothing muscle comfort"],
    usage: "Apply directly to temples, forehead, or affected areas as needed.",
    keyIngredients: ["Menthol", "Eucalyptus Oil", "Peppermint Oil", "Wintergreen"],
    
    targetBodySystems: ["musculoskeletal", "neurological"],
    activeCompounds: ["Menthol", "Eucalyptol", "Methyl salicylate"],
    mechanismOfAction: [
      "Menthol activates TRPM8 cold receptors",
      "Provides counter-irritant pain relief",
      "Eucalyptus reduces inflammation",
      "Peppermint soothes muscle tension"
    ],
    contraindications: ["Open wounds", "Eyes and sensitive areas"],
    pregnancySafe: false,
    childSafe: false,
    
    systemRelevance: {
      musculoskeletal: 0.7,
      neurological: 0.6
    },
    
    clinicalEvidence: ["Menthol shown to provide topical pain relief"],
    dosageInstructions: "Apply topically as needed",
    safetyWarnings: ["Avoid eyes and sensitive areas", "Not for broken skin"]
  },
  {
    name: "NTDiarr Pills",
    category: "ELEMENTS",
    description: "Natural diarrhea relief supplement.",
    benefits: ["Relieves diarrhea symptoms", "Supports digestive balance", "Natural herbal formula", "Fast-acting relief"],
    usage: "Take as directed on the packaging.",
    keyIngredients: ["Natural anti-diarrheal blend", "Probiotics"],
    
    targetBodySystems: ["gastrointestinal"],
    activeCompounds: ["Anti-diarrheal herbs", "Probiotics"],
    mechanismOfAction: [
      "Reduces intestinal motility",
      "Absorbs excess fluid",
      "Supports gut flora recovery"
    ],
    contraindications: ["Severe dehydration (seek medical help)"],
    pregnancySafe: false,
    childSafe: false,
    
    systemRelevance: {
      gastrointestinal: 0.9
    },
    
    clinicalEvidence: ["Natural anti-diarrheal herbs shown to provide symptom relief"],
    dosageInstructions: "As directed on packaging",
    safetyWarnings: ["Seek medical help for severe diarrhea", "Consult doctor if pregnant"]
  },
  {
    name: "GymEase Tea",
    category: "Digestive Health",
    description: "Tea designed for blood sugar regulation.",
    benefits: ["Regulates blood sugar", "Reduces glucose absorption", "Increases insulin secretion", "Anti-oxidant properties"],
    usage: "Brew and drink as tea.",
    keyIngredients: ["Blood sugar regulating herbs", "Gymnema Sylvestre", "Bitter Melon"],
    
    targetBodySystems: ["metabolic", "gastrointestinal"],
    activeCompounds: ["Gymnemic acids", "Charantin", "Polypeptide-p"],
    mechanismOfAction: [
      "Gymnema reduces sugar absorption in intestines",
      "Bitter melon mimics insulin action",
      "Supports pancreatic function",
      "Provides antioxidant protection"
    ],
    contraindications: ["Diabetes medication (may enhance effects)"],
    pregnancySafe: false,
    childSafe: false,
    
    systemRelevance: {
      metabolic: 0.85,
      gastrointestinal: 0.5
    },
    
    clinicalEvidence: ["Gymnema shown to reduce blood sugar levels", "Bitter melon has hypoglycemic effects"],
    dosageInstructions: "Brew and drink as tea",
    safetyWarnings: ["Consult doctor if pregnant", "Monitor blood sugar if diabetic"]
  },
  {
    name: "Novel Depile Capsules",
    category: "Digestive Health",
    description: "Natural hemorrhoid treatment without surgery.",
    benefits: ["Painless hemorrhoid control", "Gets rid of hemorrhoids without surgery", "Relieves pain and burning", "Reduces discomfort"],
    usage: "Take as directed on the packaging.",
    keyIngredients: ["Herbal blend", "Witch Hazel", "Horse Chestnut"],
    
    targetBodySystems: ["gastrointestinal"],
    activeCompounds: ["Witch hazel tannins", "Aescin", "Bioflavonoids"],
    mechanismOfAction: [
      "Witch hazel reduces inflammation and swelling",
      "Horse chestnut strengthens blood vessel walls",
      "Reduces hemorrhoid size and discomfort"
    ],
    contraindications: ["Bleeding disorders"],
    pregnancySafe: false,
    childSafe: false,
    
    systemRelevance: {
      gastrointestinal: 0.85
    },
    
    clinicalEvidence: ["Witch hazel shown to reduce hemorrhoid symptoms"],
    dosageInstructions: "As directed on packaging",
    safetyWarnings: ["Consult doctor if pregnant", "Seek medical advice for severe cases"]
  },
  {
    name: "Dr.Ts Toothpaste",
    category: "Suma Living",
    description: "Herbal toothpaste for oral health.",
    benefits: ["Promotes gum health", "Freshens breath", "Natural herbal formula", "Supports dental hygiene"],
    usage: "Brush teeth twice daily.",
    keyIngredients: ["Herbal extracts", "Fluoride", "Tea Tree Oil"],
    
    targetBodySystems: ["integumentary"],
    activeCompounds: ["Tea tree oil", "Fluoride", "Herbal extracts"],
    mechanismOfAction: [
      "Tea tree oil provides antimicrobial protection",
      "Fluoride strengthens tooth enamel",
      "Herbal extracts reduce gum inflammation"
    ],
    contraindications: [],
    pregnancySafe: true,
    childSafe: true,
    
    systemRelevance: {
      integumentary: 0.7
    },
    
    clinicalEvidence: ["Fluoride proven to prevent tooth decay"],
    dosageInstructions: "Brush twice daily",
    safetyWarnings: ["Do not swallow", "For external use only"]
  }
];

// ═══════════════════════════════════════════════════════════════════════════════
// SCIENTIFIC ANALYSIS ENGINE
// ═══════════════════════════════════════════════════════════════════════════════

export interface AnalysisResult {
  understoodProblem: string;
  biologicalContext: string[];
  relevantBodySystems: string[];
  scientificKeywords: string[];
  productMatches: ProductMatch[];
  reasoning: string;
  confidence: number;
}

export interface ProductMatch {
  product: ProductScientificProfile;
  relevanceScore: number;
  matchingFactors: string[];
  scientificReasoning: string;
}

/**
 * Analyze a customer message and understand the health concern scientifically
 */
export function analyzeCustomerProblem(message: string): {
  understoodProblem: string;
  biologicalContext: string[];
  relevantBodySystems: string[];
  scientificKeywords: string[];
  confidence: number;
} {
  const lowerMessage = message.toLowerCase();
  
  const relevantBodySystems: string[] = [];
  const scientificKeywords: string[] = [];
  const biologicalContext: string[] = [];
  let totalConfidence = 0;
  let matchCount = 0;
  
  // Analyze each body system
  for (const [system, data] of Object.entries(BODY_SYSTEMS)) {
    let systemScore = 0;
    
    // Check scientific terms (higher weight: 3 points)
    for (const term of data.scientificTerms) {
      if (lowerMessage.includes(term.toLowerCase())) {
        systemScore += 3;
        scientificKeywords.push(term);
      }
    }
    
    // Check layman terms (standard weight: 1 point)
    for (const term of data.laymanTerms) {
      if (lowerMessage.includes(term.toLowerCase())) {
        systemScore += 1;
        scientificKeywords.push(term);
      }
    }
    
    // Check biological processes
    for (const process of data.biologicalProcesses) {
      if (lowerMessage.includes(process.toLowerCase())) {
        systemScore += 2;
        biologicalContext.push(process);
      }
    }
    
    if (systemScore > 0) {
      relevantBodySystems.push(system);
      totalConfidence += Math.min(systemScore / 10, 1);
      matchCount++;
    }
  }
  
  // Calculate overall confidence
  const confidence = matchCount > 0 ? Math.min(totalConfidence / matchCount, 1) : 0;
  
  // Generate understood problem description
  const understoodProblem = generateProblemDescription(relevantBodySystems, scientificKeywords);
  
  return {
    understoodProblem,
    biologicalContext: [...new Set(biologicalContext)],
    relevantBodySystems: [...new Set(relevantBodySystems)],
    scientificKeywords: [...new Set(scientificKeywords)],
    confidence
  };
}

/**
 * Generate a human-readable description of the understood problem
 */
function generateProblemDescription(bodySystems: string[], _keywords: string[]): string {
  if (bodySystems.length === 0) {
    return "General health concern or wellness inquiry";
  }
  
  const systemDescriptions = bodySystems.map(system => {
    switch (system) {
      case "musculoskeletal": return "musculoskeletal/joint health concern";
      case "cardiovascular": return "cardiovascular/heart health concern";
      case "neurological": return "neurological/brain health concern";
      case "immune": return "immune system concern";
      case "metabolic": return "metabolic/endocrine concern";
      case "gastrointestinal": return "digestive system concern";
      case "respiratory": return "respiratory system concern";
      case "genitourinary": return "genitourinary health concern";
      case "reproductive": return "reproductive health concern";
      case "integumentary": return "skin/integumentary concern";
      case "ocular": return "eye/vision health concern";
      case "endocrine": return "endocrine/hormonal concern";
      case "pediatric": return "children's health concern";
      default: return `${system} health concern`;
    }
  });
  
  return systemDescriptions.join(" and ");
}

/**
 * Find the most relevant products for a given health concern
 * This evaluates ALL 45+ products against the customer's problem
 */
export function findRelevantProducts(
  bodySystems: string[],
  keywords: string[],
  limit: number = 5
): ProductMatch[] {
  const matches: ProductMatch[] = [];
  
  for (const product of PRODUCT_DATABASE) {
    const match = evaluateProductRelevance(product, bodySystems, keywords);
    if (match.relevanceScore > 0.1) { // Minimum threshold
      matches.push(match);
    }
  }
  
  // Sort by relevance score (highest first)
  matches.sort((a, b) => b.relevanceScore - a.relevanceScore);
  
  // Return top matches
  return matches.slice(0, limit);
}

/**
 * Evaluate how relevant a specific product is to the customer's health concern
 */
function evaluateProductRelevance(
  product: ProductScientificProfile,
  bodySystems: string[],
  keywords: string[]
): ProductMatch {
  let relevanceScore = 0;
  const matchingFactors: string[] = [];
  
  // 1. Body system relevance (40% weight)
  let systemScore = 0;
  for (const system of bodySystems) {
    if (product.systemRelevance[system]) {
      systemScore += product.systemRelevance[system];
      matchingFactors.push(`Targets ${system} system`);
    }
  }
  if (bodySystems.length > 0) {
    systemScore /= bodySystems.length;
  }
  relevanceScore += systemScore * 0.4;
  
  // 2. Keyword matching (30% weight)
  let keywordScore = 0;
  const productTerms = [
    ...product.keyIngredients.map(i => i.toLowerCase()),
    ...product.benefits.map(b => b.toLowerCase()),
    ...product.description.toLowerCase().split(/\s+/)
  ];
  
  for (const keyword of keywords) {
    const lowerKeyword = keyword.toLowerCase();
    if (productTerms.some(term => term.includes(lowerKeyword) || lowerKeyword.includes(term))) {
      keywordScore += 1;
      matchingFactors.push(`Matches keyword: ${keyword}`);
    }
  }
  if (keywords.length > 0) {
    keywordScore = Math.min(keywordScore / keywords.length, 1);
  }
  relevanceScore += keywordScore * 0.3;
  
  // 3. Active compounds relevance (20% weight)
  let compoundScore = 0;
  for (const compound of product.activeCompounds) {
    if (keywords.some(kw => compound.toLowerCase().includes(kw.toLowerCase()) || kw.toLowerCase().includes(compound.toLowerCase()))) {
      compoundScore += 0.2;
      matchingFactors.push(`Contains active compound: ${compound}`);
    }
  }
  compoundScore = Math.min(compoundScore, 1);
  relevanceScore += compoundScore * 0.2;
  
  // 4. Mechanism of action relevance (10% weight)
  let mechanismScore = 0;
  for (const mechanism of product.mechanismOfAction) {
    if (bodySystems.some(system => mechanism.toLowerCase().includes(system.toLowerCase()))) {
      mechanismScore += 0.1;
      matchingFactors.push(`Mechanism: ${mechanism}`);
    }
  }
  mechanismScore = Math.min(mechanismScore, 1);
  relevanceScore += mechanismScore * 0.1;
  
  // Generate scientific reasoning
  const scientificReasoning = generateScientificReasoning(product, bodySystems, keywords, matchingFactors);
  
  return {
    product,
    relevanceScore: Math.min(relevanceScore, 1),
    matchingFactors: matchingFactors.slice(0, 5), // Top 5 factors
    scientificReasoning
  };
}

/**
 * Generate scientific reasoning for why a product is recommended
 */
function generateScientificReasoning(
  product: ProductScientificProfile,
  bodySystems: string[],
  _keywords: string[],
  _matchingFactors: string[]
): string {
  const parts: string[] = [];
  
  // Explain body system targeting
  const targetedSystems = bodySystems.filter(s => product.systemRelevance[s] > 0.5);
  if (targetedSystems.length > 0) {
    parts.push(`This product targets the ${targetedSystems.join(" and ")} system(s) with a relevance score of ${Math.round(product.systemRelevance[targetedSystems[0]] * 100)}%`);
  }
  
  // Explain active compounds
  if (product.activeCompounds.length > 0) {
    parts.push(`Contains key active compounds: ${product.activeCompounds.slice(0, 3).join(", ")}`);
  }
  
  // Explain mechanism
  if (product.mechanismOfAction.length > 0) {
    parts.push(`Works by: ${product.mechanismOfAction[0]}`);
  }
  
  return parts.join(". ");
}

/**
 * Generate the final recommendation with scientific analysis
 */
export function generateRecommendation(
  message: string,
  products: Array<{ name: string; category: string; description: string; benefits: string[]; usage: string; keyIngredients: string[]; price?: string }>,
  whatsappLink: string
): string {
  // Step 1: Analyze the customer problem
  const analysis = analyzeCustomerProblem(message);
  
  // Step 2: Find relevant products from the complete database
  const productMatches = findRelevantProducts(
    analysis.relevantBodySystems,
    analysis.scientificKeywords,
    5
  );
  
  // Step 3: Also check the live catalog products
  const liveCatalogMatches = findLiveCatalogMatches(
    analysis.relevantBodySystems,
    analysis.scientificKeywords,
    products,
    5
  );
  
  // Step 4: Merge and deduplicate results
  const allMatches = mergeProductMatches(productMatches, liveCatalogMatches);
  
  // Step 5: Build full AnalysisResult with product matches and reasoning
  const fullAnalysis: AnalysisResult = {
    ...analysis,
    productMatches: allMatches,
    reasoning: `Analyzed ${analysis.relevantBodySystems.length} body systems, found ${allMatches.length} product matches`,
  };
  return formatRecommendation(fullAnalysis, allMatches, whatsappLink);
}

/**
 * Find matches from the live product catalog (user-provided products)
 */
function findLiveCatalogMatches(
  bodySystems: string[],
  keywords: string[],
  products: Array<{ name: string; category: string; description: string; benefits: string[]; usage: string; keyIngredients: string[] }>,
  limit: number
): ProductMatch[] {
  const matches: ProductMatch[] = [];
  
  for (const product of products) {
    let score = 0;
    const matchingFactors: string[] = [];
    
    // Check benefits for keyword matches
    for (const benefit of product.benefits) {
      const lowerBenefit = benefit.toLowerCase();
      for (const keyword of keywords) {
        if (lowerBenefit.includes(keyword.toLowerCase())) {
          score += 1;
          matchingFactors.push(`Benefit matches: ${keyword}`);
        }
      }
    }
    
    // Check ingredients for relevance
    for (const ingredient of product.keyIngredients) {
      const lowerIngredient = ingredient.toLowerCase();
      for (const keyword of keywords) {
        if (lowerIngredient.includes(keyword.toLowerCase())) {
          score += 0.5;
          matchingFactors.push(`Ingredient matches: ${keyword}`);
        }
      }
    }
    
    // Check description for body system relevance
    const lowerDesc = product.description.toLowerCase();
    for (const system of bodySystems) {
      if (BODY_SYSTEMS[system]) {
        const systemTerms = [...BODY_SYSTEMS[system].scientificTerms, ...BODY_SYSTEMS[system].laymanTerms];
        for (const term of systemTerms) {
          if (lowerDesc.includes(term.toLowerCase())) {
            score += 0.5;
            matchingFactors.push(`Description matches ${system}: ${term}`);
          }
        }
      }
    }
    
    if (score > 0) {
      // Create a ProductScientificProfile-like object
      const profile: ProductScientificProfile = {
        name: product.name,
        category: product.category,
        description: product.description,
        benefits: product.benefits,
        usage: product.usage,
        keyIngredients: product.keyIngredients,
        targetBodySystems: bodySystems,
        activeCompounds: product.keyIngredients,
        mechanismOfAction: [],
        contraindications: [],
        pregnancySafe: true,
        childSafe: true,
        systemRelevance: {},
        clinicalEvidence: [],
        dosageInstructions: product.usage,
        safetyWarnings: []
      };
      
      matches.push({
        product: profile,
        relevanceScore: Math.min(score / 10, 1),
        matchingFactors: matchingFactors.slice(0, 3),
        scientificReasoning: `Live catalog product with ${matchingFactors.length} matching factors`
      });
    }
  }
  
  matches.sort((a, b) => b.relevanceScore - a.relevanceScore);
  return matches.slice(0, limit);
}

/**
 * Merge product matches from database and live catalog
 */
function mergeProductMatches(
  databaseMatches: ProductMatch[],
  liveCatalogMatches: ProductMatch[]
): ProductMatch[] {
  const merged = [...databaseMatches];
  const seenNames = new Set(databaseMatches.map(m => m.product.name.toLowerCase()));
  
  for (const match of liveCatalogMatches) {
    if (!seenNames.has(match.product.name.toLowerCase())) {
      merged.push(match);
      seenNames.add(match.product.name.toLowerCase());
    }
  }
  
  merged.sort((a, b) => b.relevanceScore - a.relevanceScore);
  return merged.slice(0, 5);
}

/**
 * Format the recommendation for the customer
 */
function formatRecommendation(
  analysis: AnalysisResult,
  matches: ProductMatch[],
  whatsappLink: string
): string {
  const greeting = getEATimeGreeting();
  
  let response = "";
  
  // Emergency check
  if (analysis.confidence < 0.1) {
    response = `${greeting}! 😊 I'd love to help you find the right supplement! Could you tell me a bit more about what you're looking for?\n\nFor example, are you looking for something for:\n• Joint pain, arthritis, or mobility\n• Energy, fatigue, or stamina\n• Immunity, infections, or recovery\n• Skin, beauty, or anti-aging\n• Digestion, gut health, or detox\n• Weight management\n• Heart health, blood pressure\n• Brain, memory, or focus\n• Diabetes or blood sugar\n• Sleep, stress, or anxiety\n\nOr simply tell me what health problem you're dealing with — I'll match you with the best BF Suma products! 💪\n\nFor personalized assistance and to order, chat with us on WhatsApp: ${whatsappLink}`;
    return response;
  }
  
  // Build recommendation
  response = `I recommend:\n`;
  
  matches.forEach((match, index) => {
    const product = match.product;
    response += `${index + 1}. ${product.name} — ${product.benefits[0] || product.description.substring(0, 60)}\n`;
  });
  
  response += `\nThese are the two BEST supplements for your situation:\n\n`;
  
  // Top 2 detailed recommendations
  matches.slice(0, 2).forEach((match, index) => {
    const product = match.product;
    response += `${index + 1}. ${product.name} — ${product.benefits[0] || "Supports your health concern"}\n`;
    response += `Dosage: ${product.dosageInstructions}\n`;
    response += `When to take: ${product.usage}\n`;
    response += `How to take: Follow product instructions\n`;
    response += `Safety: ${product.safetyWarnings.join("; ") || "Generally well tolerated"}\n\n`;
  });
  
  if (matches.length > 2) {
    response += `You can also try products 3-${matches.length} listed above for additional support.\n`;
  }
  
  // Add safety warnings based on analysis
  if (analysis.relevantBodySystems.length > 0) {
    response += `\n⚠️ For personalized guidance on using these supplements for your specific situation, chat with us on WhatsApp: ${whatsappLink}\n`;
  }
  
  return response;
}

/**
 * Get time-aware greeting (East Africa UTC+3)
 */
function getEATimeGreeting(): string {
  const now = new Date();
  const eatHour = (now.getUTCHours() + 3) % 24;
  
  if (eatHour >= 5 && eatHour < 12) return "Good morning";
  if (eatHour >= 12 && eatHour < 17) return "Good afternoon";
  if (eatHour >= 17 && eatHour < 21) return "Good evening";
  return "Hello";
}

/**
 * Main entry point: Analyze and recommend products
 * This is the central intelligence layer that the recommendation engine calls
 */
export function analyzeAndRecommend(
  customerMessage: string,
  products: Array<{ name: string; category: string; description: string; benefits: string[]; usage: string; keyIngredients: string[]; price?: string }>,
  whatsappLink: string
): string {
  return generateRecommendation(customerMessage, products, whatsappLink);
}
