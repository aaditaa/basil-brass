import { describe, expect, it } from "vitest";
import { classifyRules, extractDietary } from "@/lib/classify-rules";

const c = (t: string) => classifyRules(t);

describe("layer 1 rules classifier", () => {
  it.each([
    ["yes", "ATTENDING", 0],
    ["Count me in!", "ATTENDING", 0],
    ["I'll be there +2", "ATTENDING", 2],
    ["Yes, bringing my wife, she's vegetarian", "ATTENDING", 1],
    ["me and my husband will come", "ATTENDING", 1],
    ["yes, two of us", "ATTENDING", 1],
    ["No worries, I'll be there", "ATTENDING", 0],
    ["Can't wait, see you there", "ATTENDING", 0],
    ["no", "DECLINED", 0],
    ["Sorry, can't make it", "DECLINED", 0],
    ["I'm not coming, apologies", "DECLINED", 0],
    ["unsubscribe", "OPT_OUT", 0],
    ["STOP", "OPT_OUT", 0],
    ["remove me from this list", "OPT_OUT", 0],
    ["please leave me alone", "OPT_OUT", 0],
    ["maybe", "UNCLEAR", 0],
    ["let me check", "UNCLEAR", 0],
    ["probably", "UNCLEAR", 0],
    ["depends on my flight", "UNCLEAR", 0],
  ])("%s -> %s (+%i)", (text, intent, plus) => {
    const v = c(text);
    expect(v.intent).toBe(intent);
    expect(v.plus_ones).toBe(plus);
  });

  it("settles clear cases with high confidence", () => {
    expect(c("yes").settled).toBe(true);
    expect(c("yes").confidence).toBeGreaterThanOrEqual(0.9);
    expect(c("hmm interesting").settled).toBe(false);
  });

  it("handles Hinglish: haan aa raha hoon, 2 log", () => {
    const v = c("haan aa raha hoon, 2 log");
    expect(v).toMatchObject({ intent: "ATTENDING", plus_ones: 1, settled: true });
  });

  it("handles Hinglish and Hindi declines and hedges", () => {
    expect(c("nahi aa paunga, sorry").intent).toBe("DECLINED");
    expect(c("shayad, dekhte hain").intent).toBe("UNCLEAR");
    expect(c("pata nahi").intent).toBe("UNCLEAR");
    expect(c("हाँ, मैं आ रहा हूँ").intent).toBe("ATTENDING");
    expect(c("नहीं आ पाऊंगा").intent).toBe("DECLINED");
    expect(c("email mat bhejo").intent).toBe("OPT_OUT");
  });

  it("empty reply is UNCLEAR", () => {
    expect(c("").intent).toBe("UNCLEAR");
    expect(c("   ").intent).toBe("UNCLEAR");
  });

  it("extracts dietary codes and keeps the raw words", () => {
    expect(extractDietary("veg please").codes).toEqual(["VEGETARIAN"]);
    expect(extractDietary("veg please").raw).toEqual(["veg please"]);
    expect(extractDietary("no onion no garlic").codes).toEqual(["JAIN"]);
    expect(extractDietary("I'm vegan").codes).toEqual(["VEGAN"]);
    expect(extractDietary("non-veg is fine").codes).toEqual([]);
    expect(extractDietary("gluten free, nut allergy").codes).toEqual(["GLUTEN_FREE", "NUT_ALLERGY"]);
    expect(extractDietary("halal only, no pork").codes).toEqual(["HALAL", "NO_PORK"]);
    expect(extractDietary("no beef").codes).toEqual(["NO_BEEF"]);
  });
});
