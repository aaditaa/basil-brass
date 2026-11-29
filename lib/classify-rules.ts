/**
 * Layer 1: deterministic reply understanding. No model, no I/O. Pure functions.
 * Handles English, Hinglish (romanised Hindi) and Devanagari Hindi for the clear cases.
 * Anything it is not sure about is returned with settled=false for layer 2 (Gemini).
 */
import type { DietaryCode, Intent, Verdict } from "./types";

export const MAX_PLUS_ONES = 10;
export const SETTLED_THRESHOLD = 0.8;

const NUM_WORDS: Record<string, number> = {
  zero: 0, one: 1, a: 1, an: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, couple: 2, both: 2, single: 1,
};
const HINDI_NUM: Record<string, number> = {
  ek: 1, do: 2, teen: 3, tin: 3, char: 4, chaar: 4, paanch: 5, panch: 5, paach: 5, chhe: 6, che: 6, saat: 7, sat: 7, aath: 8, ath: 8, nau: 9, das: 10,
};

function toNum(s: string): number | null {
  const t = s.toLowerCase();
  if (/^\d+$/.test(t)) return Number(t);
  if (t in NUM_WORDS) return NUM_WORDS[t];
  return null;
}

export function prep(text: string): string {
  return ` ${String(text ?? "")
    .replace(/[‘’ʼ]/g, "'")
    .replace(/[“”]/g, '"')
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()} `;
}

const has = (t: string, re: RegExp) => re.test(t);

/* ---------- intent patterns ---------- */

const OPT_OUT = [
  /\bunsubscribe\b/,
  /\bstop (e-?mail|mail|messag|send|contact|spamm|bother|writ)\w*/,
  /\bstop (these|this|it)\b/,
  /\bremove me\b/,
  /\btake me off\b/,
  /\bleave me alone\b/,
  /\b(do not|don't|dont|never) (e-?mail|contact|message|write to|mail) me\b/,
  /\bno more (e-?mails?|messages|reminders)\b/,
  /\bopt(ing)? ?out\b/,
  /\b(mail|email|message|msg) (mat|na) (bhejo|karo|bhejiye|kijiye)\b/,
  /\b(pareshan|tang) (mat|na) karo\b/,
  /\bmat bhejo\b/,
];
const OPT_OUT_HI = ["ईमेल मत", "मेल मत", "परेशान मत", "मत भेजो"];

const UNCLEAR = [
  /\bmaybe\b/,
  /\bmay ?be\b/,
  /\bperhaps\b/,
  /\bpossibly\b/,
  /\bprobably\b/,
  /\bprob\b/,
  /\bnot (yet )?sure\b/,
  /\bunsure\b/,
  /\blet me (check|see|confirm|get back|think)\b/,
  /\b(i'?ll|i will|will) (check|confirm later|let you know|get back|try|see)\b/,
  /\bget back to you\b/,
  /\bdepends\b/,
  /\bdepending\b/,
  /\bmight\b/,
  /\btentative(ly)?\b/,
  /\bhopefully\b/,
  /\bif i can\b/,
  /\bif possible\b/,
  /\bnot certain\b/,
  /\bdon'?t know( yet)?\b/,
  /\bdunno\b/,
  /\b50 ?[-/]? ?50\b/,
  /\btbc\b/,
  /\btbd\b/,
  /\bshayad\b/,
  /\bdekhte hain\b/,
  /\bdekhta hoon\b/,
  /\bdekhti hoon\b/,
  /\bpata nahi(n)?\b/,
  /\bbata(unga|ungi|aunga|aungi|ta hoon)\b/,
  /\bconfirm (karunga|karungi|karta hoon|karti hoon)\b/,
];
const UNCLEAR_HI = ["शायद", "पता नहीं", "देखते हैं", "बताऊंगा", "बताऊंगी"];

// Phrases that contain decline words but are positive / neutral
const NEUTRALISE = [
  /\bno (worries|problem|issues?|doubt)\b/g,
  /\bnot a problem\b/g,
  /\bcan'?t wait\b/g,
  /\bcannot wait\b/g,
  /\bwouldn'?t miss (it|this)\b/g,
  /\bwon'?t miss (it|this)\b/g,
  /\bno onion\b/g,
  /\bno garlic\b/g,
  /\bno (beef|pork|meat|nuts?|gluten|dairy|eggs?|seafood|shellfish|alcohol)\b/g,
  /\bnon[ -]?veg\w*\b/g,
  /\bnothing (spicy|fried)\b/g,
];

const ATTEND = [
  /\byes\b/,
  /\byes+\b/,
  /\byep\b/,
  /\byup\b/,
  /\byeah\b/,
  /\bya\b/,
  /\bsure\b/,
  /\bcount (me|us) in\b/,
  /\b(i'?ll|i will|we'?ll|we will|shall) (be there|attend|come|join|make it)\b/,
  /\b(will|would) (love|be happy|be delighted|be glad) to (come|attend|join|be there)\b/,
  /\bwill be there\b/,
  /\b(i'?m|i am|we'?re|we are) (in|coming|attending|joining)\b/,
  /\battending\b/,
  /\bcoming\b/,
  /\babsolutely\b/,
  /\bdefinitely\b/,
  /\bof course\b/,
  /\bsee you (there|then|soon)\b/,
  /\blooking forward\b/,
  /\bconfirm(ed|ing)?\b/,
  /\baccept(ed|ing)?\b/,
  /\bdelighted\b/,
  /\bhappy to (join|come|attend)\b/,
  /\bpresent\b/,
  /\brsvp:? yes\b/,
  /\bon my way\b/,
  /\bok(ay)?,? (i'?ll|we'?ll) come\b/,
  /\bhaa?n\b/,
  /\bhaanji\b/,
  /\bji haa?n\b/,
  /\bhaa\b/,
  /\baa raha\b/,
  /\baa rahi\b/,
  /\baa rahe\b/,
  /\baaunga\b/,
  /\baaungi\b/,
  /\baayenge\b/,
  /\baayega\b/,
  /\bzaroor\b/,
  /\bzarur\b/,
  /\bpakka\b/,
  /\bbilkul\b/,
  /\bcan'?t wait\b/,
  /\bcannot wait\b/,
  /\bwouldn'?t miss\b/,
  /\bwon'?t miss\b/,
  /^ ?(y|ok|okay|done|in|👍|✅) ?$/,
];
const ATTEND_HI = ["हाँ", "हां", "आ रहा", "आ रही", "आऊंगा", "आऊंगी", "ज़रूर", "जरूर", "बिल्कुल", "पक्का"];

const DECLINE = [
  /\bno\b/,
  /\bnope\b/,
  /\bnah\b/,
  /\b(can'?t|cannot|can not|won'?t|will not|wont|unable to|not able to|couldn'?t|could not) (make it|come|attend|join|be there|go|do it|make)\b/,
  /\bnot (coming|attending|joining|going|available)\b/,
  /\b(i'?m|i am|we'?re|we are) (out|busy|travell?ing|away)\b/,
  /\bregret(fully|s)?\b/,
  /\bdeclin(e|ed|ing)\b/,
  /\bcount (me|us) out\b/,
  /\b(will|have to|going to|gonna) miss\b/,
  /\bout of town\b/,
  /\bpass\b/,
  /\bsorry,? (i|we) can'?t\b/,
  /\bnahi(n)?\b/,
  /\bnahin\b/,
  /\bnai\b/,
  /\bnahi aa\b/,
  /\bnahi (aa )?paa?(unga|ungi|enge)\b/,
  /\bnahi aa (sakta|sakti|sakte)\b/,
  /\bmushkil hai\b/,
];
const DECLINE_HI = ["नहीं", "नही", "नहीं आ"];

/* ---------- plus-one patterns ---------- */

const COMPANION =
  "wife|husband|spouse|partner|fianc[eé]e?|girlfriend|boyfriend|son|daughter|kid|child|mother|mom|mum|father|dad|brother|sister|friend|colleague|coworker|co-worker|boss|assistant|guest|plus[- ]?one|cousin|aunt|uncle|parent|mother-in-law|father-in-law|bhai|behen|biwi|patni|pati|beta|beti|dost|mummy|papa|nephew|niece|grandson|granddaughter|grandmother|grandfather|team ?mate|manager|ma|maa";
const PLURAL_COMPANION = "kids|children|sons|daughters|friends|colleagues|coworkers|co-workers|parents|guests|brothers|sisters|cousins|team ?mates|grandchildren|family";

interface PlusOne {
  n: number;
  conf: number;
  found: boolean;
}

export function extractPlusOnes(t: string): PlusOne {
  // explicit totals for "just me"
  if (has(t, /\b(just|only) (me|myself)\b|\b(alone|solo|by myself|akela|akeli)\b/)) return { n: 0, conf: 0.95, found: true };

  let m = t.match(/\+\s?(\d{1,3})\b/);
  if (m) return { n: Number(m[1]), conf: 1, found: true };
  m = t.match(/\bplus (\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten)\b(?! of)/);
  if (m) return { n: toNum(m[1]) ?? 1, conf: 0.95, found: true };
  if (has(t, /\bplus[- ]?one\b|\bplus guest\b/)) return { n: 1, conf: 0.95, found: true };

  // totals: "two of us", "party of 3", "3 people", "table for 4", "we are 3", "2 log", "hum do"
  m = t.match(/\b(\d{1,3}|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|both) of us\b/);
  if (m) return { n: Math.max(0, (toNum(m[1]) ?? 1) - 1), conf: 0.95, found: true };
  m = t.match(/\b(?:party|group|family|table|booking|reservation) (?:of|for) (\d{1,3}|two|three|four|five|six|seven|eight|nine|ten)\b/);
  if (m) return { n: Math.max(0, (toNum(m[1]) ?? 1) - 1), conf: 0.95, found: true };
  m = t.match(/\b(?:we(?:'ll| will)? be|we are|we're|there will be|there'll be|total(?: of)?|in total|count of)\s?(\d{1,3}|two|three|four|five|six|seven|eight|nine|ten)\b/);
  if (m) return { n: Math.max(0, (toNum(m[1]) ?? 1) - 1), conf: 0.9, found: true };
  m = t.match(/\b(\d{1,3}|two|three|four|five|six|seven|eight|nine|ten) (people|persons|pax|guests total|seats|attendees|adults|members|heads)\b/);
  if (m) return { n: Math.max(0, (toNum(m[1]) ?? 1) - 1), conf: 0.9, found: true };
  m = t.match(/\b(\d{1,3}|ek|do|teen|tin|char|chaar|paanch|panch|paach|chhe|che|saat|aath|nau|das) (log|logon|jan|jane|members|sadasya)\b/);
  if (m) {
    const n = /^\d+$/.test(m[1]) ? Number(m[1]) : HINDI_NUM[m[1]] ?? 1;
    return { n: Math.max(0, n - 1), conf: 0.9, found: true };
  }
  m = t.match(/\bhum (\d{1,3}|do|teen|tin|char|chaar|paanch|panch)\b/);
  if (m) {
    const n = /^\d+$/.test(m[1]) ? Number(m[1]) : HINDI_NUM[m[1]] ?? 1;
    return { n: Math.max(0, n - 1), conf: 0.9, found: true };
  }

  // companions: "bringing my wife and two kids", "me and my husband", "with my partner"
  let count = 0;
  let conf = 0.9;
  let found = false;
  const numbered = new RegExp(`\\b(\\d{1,2}|a|an|one|two|three|four|five|six|seven|eight|nine|ten|couple of) (?:of )?(?:my |our )?(?:${PLURAL_COMPANION}|${COMPANION}s?)\\b`, "g");
  const seenSpans: [number, number][] = [];
  for (const mm of t.matchAll(numbered)) {
    const k = mm[1] === "couple of" ? 2 : toNum(mm[1]) ?? 1;
    count += k;
    found = true;
    seenSpans.push([mm.index ?? 0, (mm.index ?? 0) + mm[0].length]);
  }
  const single = new RegExp(`\\b(?:my|our|mera|meri|apni|apne|his|her) (?:${COMPANION})\\b`, "g");
  for (const mm of t.matchAll(single)) {
    const s = mm.index ?? 0;
    if (seenSpans.some(([a, b]) => s >= a && s < b)) continue;
    count += 1;
    found = true;
  }
  const plural = new RegExp(`\\b(?:my|our) (?:${PLURAL_COMPANION})\\b`, "g");
  for (const mm of t.matchAll(plural)) {
    const s = mm.index ?? 0;
    if (seenSpans.some(([a, b]) => s >= a && s < b)) continue;
    count += 2;
    conf = 0.6; // unknown number of kids / friends
    found = true;
  }
  if (!found && has(t, /\bbringing (someone|somebody|a guest|a friend|a date|company)\b/)) {
    count = 1;
    found = true;
  }
  if (found) {
    // a companion who is explicitly not coming
    if (has(t, /\b(without|minus|but not|except) (my|our)\b|\b(he|she|they|wife|husband|partner)( (can'?t|cannot|won'?t|isn'?t|is not))\b/)) conf = 0.5;
    return { n: count, conf, found: true };
  }
  return { n: 0, conf: 1, found: false };
}

/* ---------- dietary ---------- */

const DIETARY_RULES: { code: DietaryCode; re: RegExp; hi?: string[] }[] = [
  { code: "JAIN", re: /\bjain\b|\bno onion\b.*\bgarlic\b|\bno garlic\b.*\bonion\b|\bwithout onion\b|\bwithout garlic\b|\bno onion\b|\bno garlic\b|\bno root vegetables?\b|\bpyaaz\b.*\blehsun\b/, hi: ["जैन", "प्याज़", "लहसुन"] },
  { code: "VEGAN", re: /\bvegan\b|\bplant[- ]based\b/ },
  { code: "VEGETARIAN", re: /(?<!non[ -]?)\bveg\b(?!an)|(?<!non[ -]?)\bvegetarian\b|\bveggie\b|\bpure veg\b|\bshakahari\b|\bno meat\b|\bdon'?t eat meat\b|\beggetarian\b|\bghaas phoos\b/, hi: ["शाकाहारी"] },
  { code: "GLUTEN_FREE", re: /\bgluten\b|\bceliac\b|\bcoeliac\b|\bwheat[- ]free\b|\bno wheat\b/ },
  { code: "NUT_ALLERGY", re: /\bnut(s)?\b.*\ballerg|\ballerg\w* to (pea)?nuts?\b|\bpeanuts?\b|\btree nuts?\b|\bno nuts?\b|\bnut[- ]free\b|\bnut allergy\b/ },
  { code: "HALAL", re: /\bhalal\b/ },
  { code: "NO_BEEF", re: /\bno beef\b|\bdon'?t eat beef\b|\bbeef[- ]free\b|\bwithout beef\b|\bnot? eat(ing)? beef\b/ },
  { code: "NO_PORK", re: /\bno pork\b|\bdon'?t eat pork\b|\bpork[- ]free\b|\bwithout pork\b|\bnot? eat(ing)? pork\b/ },
  { code: "OTHER", re: /\blactose\b|\bdairy\b|\bshellfish\b|\bseafood allerg|\bdiabetic\b|\bketo\b|\beggless\b|\bno eggs?\b|\bsoy allerg|\bkosher\b|\bshellfish\b|\b(allergy|allergic)\b/ },
];

export function extractDietary(text: string): { codes: DietaryCode[]; raw: string[] } {
  const t = prep(text);
  const codes: DietaryCode[] = [];
  const raw: string[] = [];
  const clauses = String(text ?? "").split(/[.,;!?\n]|\band\b|\bbut\b/i).map((c) => c.trim()).filter(Boolean);
  for (const rule of DIETARY_RULES) {
    const hit = rule.re.test(t) || (rule.hi ?? []).some((h) => t.includes(h));
    if (!hit) continue;
    if (rule.code === "OTHER" && codes.includes("NUT_ALLERGY") && !/\blactose\b|\bdairy\b|\bshellfish\b|\bdiabetic\b|\bketo\b|\begg/.test(t)) continue;
    if (rule.code === "VEGETARIAN" && (codes.includes("VEGAN") || codes.includes("JAIN")) && !/\bvegetarian\b|\bveg\b/.test(t.replace(/\bvegan\b/g, ""))) continue;
    codes.push(rule.code);
    const c = clauses.find((cl) => rule.re.test(prep(cl)) || (rule.hi ?? []).some((h) => cl.includes(h)));
    raw.push((c ?? text).slice(0, 120));
  }
  return { codes, raw: [...new Set(raw)] };
}

/* ---------- main ---------- */

export function classifyRules(text: string): Verdict {
  const original = String(text ?? "");
  const t = prep(original);
  const diet = extractDietary(original);
  const base = { dietary: diet.codes, dietary_raw: diet.raw, classified_by: "rules" as const };

  if (t.trim() === "") {
    return { ...base, intent: "UNCLEAR", plus_ones: 0, confidence: 1, rationale: "Empty reply.", settled: true };
  }

  const optOut = OPT_OUT.some((re) => has(t, re)) || OPT_OUT_HI.some((h) => t.includes(h)) || has(t, /^ ?stop\.? ?$/);
  if (optOut) {
    return { ...base, intent: "OPT_OUT", plus_ones: 0, confidence: 0.97, rationale: "Guest asked not to be contacted.", settled: true };
  }

  const neutral = NEUTRALISE.reduce((acc, re) => acc.replace(re, " "), t);
  const unclear = UNCLEAR.some((re) => has(t, re)) || UNCLEAR_HI.some((h) => t.includes(h));
  const positive = t.replace(/(\bnot|n't|\bnever|\bnahi|\bnahin) (be |really |actually )?(coming|attending|joining|there|be there|make it|going|in)\b/g, " ");
  const attend = ATTEND.some((re) => has(positive, re)) || ATTEND_HI.some((h) => t.includes(h));
  const decline = DECLINE.some((re) => has(neutral, re)) || DECLINE_HI.some((h) => t.includes(h) && !t.includes("पता नहीं"));
  const po = extractPlusOnes(t);

  let plus = po.n;
  let clamped = false;
  if (plus > MAX_PLUS_ONES) {
    plus = MAX_PLUS_ONES;
    clamped = true;
  }

  // "pata nahi" contains "nahi" - hedges win over the decline word inside them
  if (unclear) {
    return {
      ...base,
      intent: "UNCLEAR",
      plus_ones: 0,
      confidence: attend || decline ? 0.7 : 0.9,
      rationale: "Reply is non-committal (maybe / let me check / depends).",
      settled: !(attend && decline) && !(attend && po.found),
      clamped,
    };
  }
  if (attend && decline) {
    // e.g. "yes but my wife can't come" or "no, I mean yes"
    const lead = neutral.search(/\b(yes|yeah|yep|sure|haan|han|coming|count me in)\b/);
    const leadNo = neutral.search(/\b(no|nope|nah|can'?t|cannot|won'?t|not coming|nahi)\b/);
    const intent: Intent = lead >= 0 && (leadNo < 0 || lead < leadNo) ? "ATTENDING" : "DECLINED";
    return {
      ...base,
      intent,
      plus_ones: intent === "ATTENDING" ? plus : 0,
      confidence: 0.55,
      rationale: "Reply mixes yes and no signals.",
      settled: false,
      clamped: intent === "ATTENDING" && clamped,
    };
  }
  if (attend) {
    const conf = Math.min(1, po.found ? po.conf : 1);
    return {
      ...base,
      intent: "ATTENDING",
      plus_ones: plus,
      confidence: conf,
      rationale: po.found ? `Attending with ${plus} plus-one(s).` : "Clear acceptance.",
      settled: conf >= SETTLED_THRESHOLD,
      clamped,
    };
  }
  if (decline) {
    return { ...base, intent: "DECLINED", plus_ones: 0, confidence: 0.95, rationale: "Clear decline.", settled: true };
  }
  if (po.found && plus > 0) {
    // "me and my wife", "bringing my husband" - attendance implied
    return {
      ...base,
      intent: "ATTENDING",
      plus_ones: plus,
      confidence: Math.min(po.conf, 0.85),
      rationale: `Mentions bringing ${plus} companion(s); attendance implied.`,
      settled: po.conf >= 0.85,
      clamped,
    };
  }
  return { ...base, intent: "UNCLEAR", plus_ones: 0, confidence: 0.4, rationale: "No clear yes or no found.", settled: false };
}
