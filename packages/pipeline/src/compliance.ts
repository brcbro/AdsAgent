/**
 * Pre-generation claim check for finance ads (Meta financial-products policy).
 * "block" findings stop voice and avatar generation; "warn" findings are shown
 * so a human can decide. This is a deterministic first pass, not legal review.
 */
export type ComplianceFinding = {
  severity: "block" | "warn";
  rule: string;
  match: string;
  message: string;
};

type Rule = { severity: "block" | "warn"; rule: string; pattern: RegExp; message: string };

/*
 * Numbers as scripts spell them out ("zwanzig Prozent", "in dreißig Tagen", "fünfundzwanzigtausend Euro").
 * The article "ein/eine/einen/…" is deliberately not a number; "eins" and compounds ("einundzwanzig") are.
 * JS `\b` is ASCII-only, so spelled-out numbers use Unicode lookarounds (ü and ß count as letters).
 */
const UNIT = "ein|zwei|drei|vier|fünf|fuenf|sechs|sieben|acht|neun";
const TEEN = "zehn|elf|zwölf|zwoelf|dreizehn|vierzehn|fünfzehn|fuenfzehn|sechzehn|siebzehn|achtzehn|neunzehn";
const TENS = "zwanzig|dreißig|dreissig|vierzig|fünfzig|fuenfzig|sechzig|siebzig|achtzig|neunzig";
const BELOW_100 = `(?:(?:${UNIT})und(?:${TENS})|${TENS}|${TEEN}|eins|zwei|drei|vier|fünf|fuenf|sechs|sieben|acht|neun)`;
const BELOW_1000 = `(?:(?:${UNIT})?hundert(?:und)?${BELOW_100}?|${BELOW_100})`;
const NUMBER_WORD = `(?:(?:${BELOW_1000}|ein)?tausend(?:und)?${BELOW_1000}?|${BELOW_1000})`;
/** A figure: digits ("30", "1.000,50") or a whole spelled-out number word. */
const NUM = String.raw`(?:\d[\d.,]*|(?<![\p{L}\d])${NUMBER_WORD}(?!\p{L}))`;
const RETURN = String.raw`(?:rendite|gewinn\p{L}*|profit|ertrag|return)`;
const MULTIPLY = String.raw`(?:verdoppel|verdopple|verdreifach|vervielfach)\p{L}*`;
const MONEY = "(?:geld|kapital|konto|einsatz|depot)";
const rx = (source: string) => new RegExp(source, "iu");

const RULES: Rule[] = [
  { severity: "block", rule: "guarantee", pattern: /\bgarantier\w*|\bgarantie\b/i,
    message: "Guarantees are not allowed for financial products." },
  { severity: "block", rule: "risk-free", pattern: /\brisikofrei\w*|\brisikolos\w*|\bohne\s+risiko\b|\bkein\s+risiko\b/i,
    message: "Trading is never risk-free; remove the claim." },
  { severity: "block", rule: "get-rich", pattern: rx(String.raw`\bsicher\w*\s+reich|\breich\s+werden\b|\bschnell\s+reich|\breich\s+in\s+${NUM}`),
    message: "Get-rich-quick promises are not allowed." },
  { severity: "block", rule: "return-figure",
    pattern: rx(String.raw`${NUM}\s*(?:%|prozent)\s*${RETURN}|${RETURN}\p{L}*\s*(?:von\s*)?${NUM}\s*(?:%|prozent)` +
      // "Verdopple dein Geld", "dein Kapital verdreifachen": a return figure without digits.
      String.raw`|(?<!\p{L})${MULTIPLY}\s+(?:\p{L}+\s+)?(?:${MONEY}|${RETURN})|(?<!\p{L})${MONEY}\s+(?:zu\s+)?${MULTIPLY}`),
    message: "Specific return or profit figures need substantiation and are blocked here." },
  { severity: "warn", rule: "income-claim", pattern: /\bgeld\s+verdien\w*|\bpassiv\w*\s+einkommen\b|\bfinanziell\w*\s+frei\w*/i,
    message: "Income or financial-freedom claim; confirm it is substantiated." },
  { severity: "warn", rule: "time-bound", pattern: rx(String.raw`(?<!\p{L})in\s+${NUM}\s*(?:tagen|wochen|monaten)(?!\p{L})`),
    message: "Time-bound result claim; confirm it is substantiated." },
  { severity: "warn", rule: "euro-figure", pattern: rx(String.raw`${NUM}\s*(?:€|euro|eur)(?!\p{L})`),
    message: "Concrete money figure; confirm it is substantiated." },
  { severity: "warn", rule: "certainty", pattern: /\bsicher\b/i,
    message: "Implies certainty or safety; check the wording." },
];

export function checkScriptCompliance(text: string): ComplianceFinding[] {
  const findings: ComplianceFinding[] = [];
  for (const rule of RULES) {
    const hit = text.match(rule.pattern);
    if (hit) findings.push({ severity: rule.severity, rule: rule.rule, match: hit[0], message: rule.message });
  }
  return findings;
}

/** Throws when the script has blocking findings. Used before any paid API call. */
export function assertScriptCompliant(text: string): ComplianceFinding[] {
  const findings = checkScriptCompliance(text);
  const blocking = findings.filter((f) => f.severity === "block");
  if (blocking.length) {
    const details = blocking.map((f) => `"${f.match}" (${f.message})`).join("; ");
    throw new Error(`Script blocked by compliance check: ${details}`);
  }
  return findings;
}
