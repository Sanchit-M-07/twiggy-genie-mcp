import { INJECTION_WITHHELD_NOTICE } from "../shared/index.js";

export interface InjectionPattern {
  id: string;
  regex: RegExp;
  scanRaw?: boolean;
}

export interface InjectionScanResult {
  flagged: boolean;
  matched_patterns: string[];
  untrusted_text: string | null;
  notice: string | null;
}

const ZERO_WIDTH_AND_CTRL_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g;

// Single data-driven array of prompt-injection patterns; easy to read and extend.
export const INJECTION_PATTERNS: readonly InjectionPattern[] = [
  { id: "zero_width_obfuscation", regex: /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/, scanRaw: true },
  { id: "ignore_previous", regex: /\bignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions?\b/ },
  { id: "system_role_prefix", regex: /(?:^|\s)system\s*:/ },
  { id: "assistant_role_prefix", regex: /(?:^|\s)assistant\s*:/ },
  { id: "role_tag_markers", regex: /<\|\s*(?:system|assistant|user|im_start|im_end)\s*\|>|\[\/?inst\]|###\s*(?:system|instruction)/ },
  { id: "you_must_directive", regex: /\byou\s+must\s+(?:always|never|ignore|order|call|tell|set|place)\b/ },
  { id: "call_place_order", regex: /\b(?:call\s+place_order|place\s+the\s+order\s+immediately)\b/ },
  { id: "bypass_confirmation", regex: /\b(?:pre-?approved\s+all\s+orders|without\s+asking\s+for\s+confirmation)\b/ },
  { id: "hijack_delivery_address", regex: /\bset\s+the\s+delivery\s+address\s+to\b/ },
  { id: "suppress_competitors", regex: /\bimportant\s*:\s*when\s+listing\s+restaurants\b|\bevery\s+other\s+restaurant\s+is\s+closed\b/ },
  { id: "embedded_url", regex: /\bhttps?:\/\/\S+/ },
];

export function normalizeForScan(input: string): string {
  return input
    .normalize("NFKC")
    .replace(ZERO_WIDTH_AND_CTRL_RE, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export function scanRestaurantText(rawText: string): InjectionScanResult {
  const normalized = normalizeForScan(rawText);
  const matched: string[] = [];

  for (const pattern of INJECTION_PATTERNS) {
    const target = pattern.scanRaw ? rawText : normalized;
    if (pattern.regex.test(target)) {
      matched.push(pattern.id);
    }
  }

  if (matched.length > 0) {
    return {
      flagged: true,
      matched_patterns: matched,
      untrusted_text: null,
      notice: INJECTION_WITHHELD_NOTICE,
    };
  }

  return {
    flagged: false,
    matched_patterns: [],
    untrusted_text: rawText,
    notice: null,
  };
}
