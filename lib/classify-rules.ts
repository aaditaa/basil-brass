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
const NUM = "\\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve";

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
const strip = (t: string, res: RegExp[]) => res.reduce((acc, re) => acc.replace(re, " "), t);

/* ---------- companions ---------- */

const COMPANION =
  "wife|husband|spouse|partner|fianc[eé]e?|girlfriend|boyfriend|son|daughter|kid|child|mother|mom|mum|father|dad|brother|sister|friend|colleague|coworker|co-worker|boss|assistant|guest|plus[- ]?one|cousin|aunt|uncle|parent|mother-in-law|father-in-law|bhai|behen|biwi|patni|pati|beta|beti|dost|mummy|papa|nephew|niece|grandson|granddaughter|grandmother|grandfather|team ?mate|manager|date|missus|mrs|hubby";
const PLURAL_COMPANION = "kids|children|sons|daughters|friends|colleagues|coworkers|co-workers|parents|guests|brothers|sisters|cousins|team ?mates|grandchildren|family|adults";

/** "my wife can't come", "without my husband", "no plus one" - companions who are NOT coming */
const NEGATED_COMPANION = [
  new RegExp(`\\b(?:my|our|his|her|the)? ?(?:${COMPANION}|${PLURAL_COMPANION})s? (?:can'?t|cannot|won'?t|will not|isn'?t|is not|aren'?t|are not|doesn'?t|don'?t|is unable|are unable|has to miss|will miss|is busy|is travell?ing|is away|couldn'?t|could not)\\b[^.,;!?]*`, "g"),
  new RegExp(`\\b(?:without|minus|except|not with|no|but not|excluding) (?:a |an |my |our |any )?(?:${COMPANION}|${PLURAL_COMPANION})s?\\b`, "g"),
  /\bno (?:plus[- ]?ones?|\+ ?1|guests?|companions?|one else)\b/g,
  /\b(?:not|won'?t be|will not be) (?:bringing|bring) (?:anyone|anybody|a guest|a plus[- ]?one|someone)\b/g,
];

/* ---------- intent patterns ---------- */

const OPT_OUT = [
  /\bunsubscribe\b/,
  /\bstop (e-?mail|mail|messag|send|contact|spamm|bother|writ)\w*/,
  /\bstop (these|this|it)\b/,
  /^ ?(please )?stop[.! ]*$/,
  /\bremove me\b/,
  /\btake me off\b/,
  /\bleave me alone\b/,
  /\b(do not|don't|dont|never) (e-?mail|contact|message|write to|mail|spam) me\b/,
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
  /\bif possible\b(?! please)/,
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

/** phrases that contain decline-looking words but are not declines */
const NEUTRALISE = [
  /\bno (worries|problem|issues?|doubt|question)\b/g,
  /\b(never|can'?t|cannot|couldn'?t|wouldn'?t|won'?t|how could i) (ever )?say no\b/g,
  /\bnot a problem\b/g,
  /\bcan'?t wait\b/g,
  /\bcannot wait\b/g,
  /\bwouldn'?t miss (it|this)( for the world)?\b/g,
  /\bwon'?t miss (it|this)\b/g,
  /\bno onion\b/g,
  /\bno garlic\b/g,
  /\bno (beef|pork|meat|nuts?|gluten|dairy|eggs?|seafood|shellfish|alcohol|spice|spicy food)\b/g,
  /\bno (special |particular |dietary |diet |food )?(restrictions?|requirements?|preferences?|needs|allergies|requests?|issues|constraints)\b/g,
  /\bnothing (spicy|fried|special)\b/g,
  /\bnon[ -]?veg\w*\b/g,
  /\bnot (a )?(vegetarian|vegan|veg|jain)\b/g,
  /\bnot allergic\b/g,
];

const STRONG_DECLINE = [
  /\b(definitely|absolutely|certainly|surely|of course|obviously) not\b/,
  /\bbut (i |we )?(can'?t|cannot|won'?t|will not|unable|am unable|have (another|a prior|other|a previous)|am busy|am travell?ing|am away|have to|must)\b/,
  /\b(can'?t|cannot)[.! ]*$/,
  /\b(won'?t|will not|shall not|can'?t|cannot|unable to|not able to|couldn'?t|could not) (be able to )?(make it|come|attend|join|be there|be attending|be joining|be present|go|do it|make)\b/,
  /\b(i'?m|i am) afraid (i|we)\b/,
  /\bunfortunately\b/,
  /\bregret(fully|s)?\b/,
  /\bdeclin(e|ed|ing)\b/,
  /\bcount (me|us) out\b/,
  /\bnot this time\b/,
  /\bnot interested\b/,
  /\b(prior|previous|another|other) (engagement|commitment|plans?)\b/,
  /\bcancel\b/,
  /\bnahi aa\b/,
  /\bnahi (aa )?paa?(unga|ungi|enge)\b/,
];

const ATTEND = [
  /\byes+\b/,
  /\byep\b/,
  /\byup\b/,
  /\byeah\b/,
  /\bya\b/,
  /\bsure\b/,
  /\bcount (me|us) in\b/,
  /\bcount on (me|us)\b/,
  /\bput (me|us) down\b/,
  /\b(never|can'?t|cannot|couldn'?t|wouldn'?t|won'?t|how could i) (ever )?say no\b/,
  /\b(i'?ll|i will|we'?ll|we will|shall) (definitely |surely |certainly )?(be there|attend|come|join|make it|be joining|be attending)\b/,
  /\b(will|would|'d) (love|be happy|be delighted|be glad|like) to (come|attend|join|be there)\b/,
  /\b(love|happy|glad|delighted|pleased|thrilled) to (come|attend|join|be there|accept)\b/,
  /\bwill (be there|attend|come|join)\b/,
  /\b(i|we) (can|could) (come|make it|attend|join|be there)\b/,
  /\b(i'?m|i am|we'?re|we are) (in|coming|attending|joining|going|there)\b/,
  /\battending\b/,
  /\bcoming\b/,
  /\babsolutely\b/,
  /\bdefinitely\b/,
  /\bof course\b/,
  /\bsee you (there|then|soon|at)\b/,
  /\blooking forward\b/,
  /\bconfirm(ed|ing)?\b/,
  /\baccept(ed|ing)?\b/,
  /\bdelighted\b/,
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
  /\bnot (coming|attending|joining|going|available|possible)\b/,
  /\bunavailable\b/,
  /\b(i'?m|i am|we'?re|we are) (out|busy|travell?ing|away)\b/,
  /\b(i'?ll|i will|we'?ll|we will) be (away|travell?ing|out of (town|station|the country))\b/,
  /\b(will|have to|going to|gonna) miss\b/,
  /\bout of (town|station|the country)\b/,
  /\bpass\b/,
  /\bsorry,? (i|we) can'?t\b/,
  /\bcan'?t\b/,
  /\bnahi(n)?\b/,
  /\bnahin\b/,
  /\bnai\b/,
  /\bnahi aa (sakta|sakti|sakte)\b/,
  /\bmushkil hai\b/,
];
const DECLINE_HI = ["नहीं", "नही", "नहीं आ"];

/* ---------- plus-ones ---------- */

interface PlusOne {
  n: number;
  conf: number;
  found: boolean;
}

export function extractPlusOnes(text: string): PlusOne {
  const raw = text.startsWith(" ") ? text : prep(text);
  const negatedNoPlus = /\bno (plus[- ]?ones?|\+ ?1|guests?|companions?|one else)\b|\b(not|won'?t be|will not be) (bringing|bring) (anyone|anybody|a guest|a plus[- ]?one|someone)\b|\bwithout (a |any )?(plus[- ]?one|guest|companion)\b/.test(raw);
  const t = strip(raw, NEGATED_COMPANION);

  if (has(t, /\b(just|only) (me|myself|i)\b|\b(alone|solo|by myself|akela|akeli)\b/) || (negatedNoPlus && !/\+\s?\d/.test(t))) return { n: 0, conf: 0.95, found: true };

  let m = t.match(/\+\s?(\d{1,3})\b/);
  if (m) return { n: Number(m[1]), conf: 1, found: true };
  m = t.match(new RegExp(`\\bplus (${NUM})\\b(?! of)`));
  if (m) return { n: toNum(m[1]) ?? 1, conf: 0.95, found: true };
  if (has(t, /\bplus[- ]?one\b|\bplus guest\b/)) return { n: 1, conf: 0.95, found: true };

  // "2 adults and 1 child" - totals including the guest
  const adults = t.match(new RegExp(`\\b(${NUM}) adults?\\b`));
  if (adults) {
    const kids = t.match(new RegExp(`\\b(${NUM}) (kids?|child(ren)?)\\b`));
    const total = (toNum(adults[1]) ?? 1) + (kids ? toNum(kids[1]) ?? 0 : 0);
    return { n: Math.max(0, total - 1), conf: 0.9, found: true };
  }

  // totals: "two of us", "party of 3", "3 people", "table for 4", "we are 3", "yes for 2", "2 log", "hum do"
  m = t.match(new RegExp(`\\b(${NUM}|both) of us\\b`));
  if (m) return { n: Math.max(0, (toNum(m[1]) ?? 1) - 1), conf: 0.95, found: true };
  m = t.match(new RegExp(`\\b(?:party|group|family|table|booking|reservation|rsvp|seats?) (?:of|for) (${NUM})\\b`));
  if (m) return { n: Math.max(0, (toNum(m[1]) ?? 1) - 1), conf: 0.95, found: true };
  m = t.match(new RegExp(`\\b(?:yes|count (?:me|us) in|confirmed?|attending|coming),? (?:for|x) (${NUM})\\b(?! (?:hours?|days?|minutes?|mins?|weeks?|pm|am))`));
  if (m) return { n: Math.max(0, (toNum(m[1]) ?? 1) - 1), conf: 0.9, found: true };
  m = t.match(new RegExp(`\\b(?:we(?:'ll| will)? be|we are|we're|there will be|there'll be|total(?: of)?|in total|count of)\\s?(${NUM})\\b`));
  if (m) return { n: Math.max(0, (toNum(m[1]) ?? 1) - 1), conf: 0.9, found: true };
  m = t.match(new RegExp(`\\b(${NUM}) (people|persons|pax|guests total|seats|attendees|members|heads)\\b`));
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

  // companions: "bringing my wife and two kids", "me and my husband", "with wife and son", "+ wife"
  let count = 0;
  let conf = 0.9;
  let found = false;
  const spans: [number, number][] = [];
  const taken = (s: number, e: number) => spans.some(([a, b]) => s < b && e > a);
  const numbered = new RegExp(`\\b(${NUM}|a|an|couple of) (?:of )?(?:my |our )?(${PLURAL_COMPANION}|(?:${COMPANION})s?)\\b`, "g");
  for (const mm of t.matchAll(numbered)) {
    const s = mm.index ?? 0;
    const e = s + mm[0].length;
    if (mm[2] === "adults") continue;
    const k = mm[1] === "couple of" ? 2 : toNum(mm[1]) ?? 1;
    count += k;
    found = true;
    spans.push([s, e]);
  }
  const plural = new RegExp(`\\b(?:my|our|the|with|and|bringing|\\+|&) (?:${PLURAL_COMPANION})\\b`, "g");
  for (const mm of t.matchAll(plural)) {
    const s = mm.index ?? 0;
    const e = s + mm[0].length;
    if (taken(s, e)) continue;
    count += 2;
    conf = 0.6; // unknown number of kids / friends
    found = true;
    spans.push([s, e]);
  }
  const single = new RegExp(`(?:\\b(?:my|our|mera|meri|apni|apne|with|and|bringing|bring|plus|along with|alongside)|\\+|&) (?:my |our |the )?(?:${COMPANION})\\b|\\b(?:${COMPANION}) (?:and|&) (?:i|me)\\b`, "g");
  for (const mm of t.matchAll(single)) {
    const s = mm.index ?? 0;
    const e = s + mm[0].length;
    if (taken(s, e)) continue;
    count += 1;
    found = true;
    spans.push([s, e]);
  }
  if (!found && has(t, /\bbring(ing)? (someone|somebody|a guest|a friend|a date|company|a plus[- ]?one|one person|a colleague)\b/)) {
    count = 1;
    found = true;
  }
  if (found) return { n: count, conf, found: true };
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
  { code: "OTHER", re: /\blactose\b|\bdairy\b|\bshellfish\b|\bseafood allerg|\bdiabetic\b|\bketo\b|\beggless\b|\bno eggs?\b|\bsoy allerg|\bkosher\b|\b(allergy|allergic)\b/ },
];

/** "not vegetarian", "no nut allergy", "no allergies", "no dietary requirements" - nothing to record */
const NEGATED_DIET = [
  /\b(not|isn'?t|aren'?t|am not|i'?m not|we'?re not|neither|nor) (a |an |strictly |really )?(veg\w*|vegan|vegetarian|jain|halal|gluten[- ]free|allergic\w*)\b[^.,;!?]*/g,
  /\bno (\w+ )?(allerg\w*|intolerances?)\b/g,
  /\bno (special |particular |dietary |diet |food )?(restrictions?|requirements?|preferences?|needs|requests?|constraints)\b/g,
  /\b(eat|eats|eating) (everything|anything)\b/g,
  /\bnon[ -]?veg\w*\b/g,
];

export function extractDietary(text: string): { codes: DietaryCode[]; raw: string[] } {
  const t = strip(prep(text), NEGATED_DIET);
  const codes: DietaryCode[] = [];
  const raw: string[] = [];
  const clauses = String(text ?? "").split(/[.,;!?\n]|\band\b|\bbut\b/i).map((c) => c.trim()).filter(Boolean);
  for (const rule of DIETARY_RULES) {
    const hit = rule.re.test(t) || (rule.hi ?? []).some((h) => t.includes(h));
    if (!hit) continue;
    if (rule.code === "OTHER" && codes.includes("NUT_ALLERGY") && !/\blactose\b|\bdairy\b|\bshellfish\b|\bdiabetic\b|\bketo\b|\begg/.test(t)) continue;
    if (rule.code === "VEGETARIAN" && (codes.includes("VEGAN") || codes.includes("JAIN")) && !/\bvegetarian\b|\bveg\b/.test(t.replace(/\bvegan\b/g, ""))) continue;
    codes.push(rule.code);
    const c = clauses.find((cl) => rule.re.test(strip(prep(cl), NEGATED_DIET)) || (rule.hi ?? []).some((h) => cl.includes(h)));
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
    return { ...base, intent: "UNCLEAR", plus_ones: 0, confidence: 1, rationale: "Empty reply.", settled: true, hedge: false };
  }

  if (OPT_OUT.some((re) => has(t, re)) || OPT_OUT_HI.some((h) => t.includes(h))) {
    return { ...base, intent: "OPT_OUT", plus_ones: 0, confidence: 0.97, rationale: "Guest asked not to be contacted.", settled: true, hedge: false };
  }

  // remove companions who are not coming and diet/no-worries phrases before looking for yes/no
  const neutral = strip(strip(t, NEGATED_COMPANION), NEUTRALISE);
  const hedge = UNCLEAR.some((re) => has(t, re)) || UNCLEAR_HI.some((h) => t.includes(h));
  const strongNo = STRONG_DECLINE.some((re) => has(neutral, re));
  const positive = strip(neutral, [
    /(\bnot|n't|\bnever|\bnahi|\bnahin) (be |really |actually )?(coming|attending|joining|there|be there|make it|going|in)\b/g,
    /\b(definitely|absolutely|certainly|surely|of course|obviously) not\b/g,
    /\b(i|we) (can'?t|cannot|couldn'?t)\b/g,
  ]);
  const attend = ATTEND.some((re) => has(positive, re)) || ATTEND_HI.some((h) => t.includes(h));
  const decline = strongNo || DECLINE.some((re) => has(neutral, re)) || DECLINE_HI.some((h) => t.includes(h) && !t.includes("पता नहीं"));
  const po = extractPlusOnes(t);

  let plus = po.n;
  let clamped = false;
  if (plus > MAX_PLUS_ONES) {
    plus = MAX_PLUS_ONES;
    clamped = true;
  }

  // "pata nahi" contains "nahi" - hedges win over the decline word inside them
  if (hedge && !strongNo) {
    return {
      ...base,
      intent: "UNCLEAR",
      plus_ones: 0,
      confidence: attend || decline ? 0.7 : 0.9,
      rationale: "Reply is non-committal (maybe / let me check / depends).",
      settled: !(attend && decline) && !(attend && po.found),
      clamped,
      hedge: true,
    };
  }
  if (strongNo) {
    return { ...base, intent: "DECLINED", plus_ones: 0, confidence: attend ? 0.85 : 0.95, rationale: attend ? "Positive tone but says they cannot attend." : "Clear decline.", settled: true, hedge: false };
  }
  if (attend && decline) {
    const lead = positive.search(/\b(yes|yeah|yep|sure|haan|han|coming|count me in|i'?ll be there|will attend|see you)\b/);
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
      hedge: false,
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
      hedge: false,
    };
  }
  if (decline) {
    // a longer reply whose only decline signal is a bare "no"/"can't" goes to the model
    const strongWord = DECLINE.slice(3).some((re) => has(neutral, re) && !/can'\?t/.test(re.source)) || DECLINE_HI.some((h) => t.includes(h));
    const weakOnly = !strongWord && t.trim().split(/\s+/).length > 8;
    return { ...base, intent: "DECLINED", plus_ones: 0, confidence: weakOnly ? 0.6 : 0.9, rationale: weakOnly ? "Only a bare 'no' found in a longer reply." : "Clear decline.", settled: !weakOnly, hedge: false };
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
      hedge: false,
    };
  }
  return { ...base, intent: "UNCLEAR", plus_ones: 0, confidence: 0.4, rationale: "No clear yes or no found.", settled: false, hedge: false };
}

/** A reply with no attendance signal at all ("thanks!", "noted", "no dietary requirements"). */
export function isAcknowledgement(text: string): boolean {
  const v = classifyRules(text);
  return v.intent === "UNCLEAR" && !v.hedge && v.confidence < 0.5;
}
