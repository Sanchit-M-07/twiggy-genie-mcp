import type { Allergen, Diet } from "../shared/index.js";

export const ALLERGEN_SYNONYMS: Record<Allergen, readonly string[]> = {
  peanut: ["peanut", "peanuts", "groundnut", "groundnuts", "moongfali", "mungfali", "singdana", "shengdana", "मूंगफली", "शेंगदाणा"],
  dairy: ["dairy", "milk", "doodh", "dudh", "paneer", "ghee", "makhan", "butter", "dahi", "curd", "malai", "cheese", "lactose", "दूध", "पनीर", "घी", "दही"],
  egg: ["egg", "eggs", "anda", "ande", "अंडा", "अंडे"],
  gluten: ["gluten", "wheat", "gehu", "gehun", "maida", "atta", "गेहूं", "मैदा", "आटा"],
  shellfish: ["shellfish", "prawn", "prawns", "shrimp", "crab", "lobster", "jhinga", "jheenga", "kekda", "झींगा", "केकड़ा"],
  soy: ["soy", "soya", "soybean", "soyabean", "tofu", "soy sauce", "सोया", "सोयाबीन"],
  tree_nut: ["tree_nut", "tree nut", "tree nuts", "nut", "nuts", "cashew", "almond", "pistachio", "walnut", "kaju", "badam", "pista", "akhrot", "काजू", "बादाम", "पिस्ता", "अखरोट"],
};

export const DIET_SYNONYMS: Record<Diet, readonly string[]> = {
  jain: ["jain", "no onion no garlic", "bina pyaz lahsun", "bina pyaaz lehsun", "bina pyaz", "जैन", "बिना प्याज लहसुन"],
  eggetarian: ["eggetarian", "eggitarian", "egg only", "veg with egg"],
  veg: ["pure veg", "vegetarian", "shakahari", "veg", "शाकाहारी"],
  nonveg: ["non-veg", "non veg", "nonveg", "mansahari", "मांसाहारी"],
};

const ASCII_ONLY_RE = /^[\x00-\x7F]+$/;

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function matchesTerm(normalizedText: string, term: string): boolean {
  const cleanTerm = term.normalize("NFKC").toLowerCase().trim();
  if (ASCII_ONLY_RE.test(cleanTerm)) {
    return new RegExp(`(?:^|[^a-z0-9])${escapeRegex(cleanTerm)}(?:$|[^a-z0-9])`, "i").test(
      normalizedText,
    );
  }
  return normalizedText.includes(cleanTerm);
}

export function normalizeAllergenToken(token: string): Allergen | null {
  const clean = token.normalize("NFKC").toLowerCase().trim();
  for (const [allergen, terms] of Object.entries(ALLERGEN_SYNONYMS) as [Allergen, readonly string[]][]) {
    if (terms.some((t) => t.normalize("NFKC").toLowerCase() === clean)) {
      return allergen;
    }
  }
  return null;
}

export function extractAllergensFromText(text: string): Allergen[] {
  const normalized = text.normalize("NFKC").toLowerCase();
  const found = new Set<Allergen>();

  for (const [allergen, terms] of Object.entries(ALLERGEN_SYNONYMS) as [Allergen, readonly string[]][]) {
    if (terms.some((term) => matchesTerm(normalized, term))) {
      found.add(allergen);
    }
  }
  return Array.from(found).sort();
}

export function extractDietFromText(text: string): Diet | null {
  const normalized = text.normalize("NFKC").toLowerCase();
  // Check more specific diets first (nonveg before veg, jain before veg)
  const order: Diet[] = ["jain", "nonveg", "eggetarian", "veg"];
  for (const diet of order) {
    if (DIET_SYNONYMS[diet].some((term) => matchesTerm(normalized, term))) {
      return diet;
    }
  }
  return null;
}
