import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  AD_LOCATIONS,
  AD_LOCATION_GROUPS,
  KENYA_CITIES,
  KENYA_TOWNS,
  REGIONAL_CITIES,
} from "../lib/kenyaTowns";

/**
 * KENYA LOCATIONS — the owner's rule: nobody types a location in the Ad
 * Manager. The dropdown must "know all major towns or cities in Kenya", so
 * these tests check the dataset against the real country: every one of the
 * 47 county headquarters is present, the major commercial towns are there,
 * everything is alphabetical and duplicate-free, and the Ad Manager really
 * renders it as a dropdown (no free-text input left).
 */

// All 47 Kenyan county headquarters (the town that hosts each county).
const COUNTY_HQS = [
  "Nairobi", "Mombasa", "Kwale", "Kilifi", "Hola", "Lamu", "Voi",
  "Garissa", "Wajir", "Mandera", "Marsabit", "Isiolo", "Meru", "Chuka",
  "Embu", "Kitui", "Machakos", "Wote", "Ol Kalou", "Nyeri", "Kerugoya",
  "Murang'a", "Kiambu", "Lodwar", "Kapenguria", "Maralal", "Kitale",
  "Eldoret", "Iten", "Kapsabet", "Kabarnet", "Nanyuki", "Nakuru", "Narok",
  "Kajiado", "Kericho", "Bomet", "Kakamega", "Vihiga", "Bungoma", "Busia",
  "Siaya", "Kisumu", "Homa Bay", "Migori", "Kisii", "Nyamira",
];

describe("Kenya locations dataset", () => {
  it("contains every one of the 47 county headquarters", () => {
    expect(COUNTY_HQS).toHaveLength(47);
    for (const hq of COUNTY_HQS) {
      expect(AD_LOCATIONS, `missing county HQ: ${hq}`).toContain(hq);
    }
  });

  it("contains the major cities and the big commercial towns", () => {
    for (const city of ["Nairobi", "Mombasa", "Kisumu", "Nakuru", "Eldoret"]) {
      expect(KENYA_CITIES).toContain(city);
    }
    // The owner's own example neighbourhoods and other big towns must be
    // one tap away — these are where BF Suma distributors actually sell.
    for (const town of [
      "Kitengela", "Ngong", "Ongata Rongai", "Athi River", "Ruiru", "Juja",
      "Thika", "Naivasha", "Malindi", "Machakos", "Nyahururu", "Meru",
      "Kakamega", "Kisii",
    ]) {
      expect(AD_LOCATIONS, `missing major town: ${town}`).toContain(town);
    }
  });

  it("knows enough places to call itself 'all major towns' (80+ selectable)", () => {
    expect(AD_LOCATIONS.length).toBeGreaterThanOrEqual(80);
  });

  it("has no duplicates across the whole dropdown", () => {
    expect(new Set(AD_LOCATIONS).size).toBe(AD_LOCATIONS.length);
  });

  it("the Kenya towns list is alphabetical (55-year-old friendly scanning)", () => {
    const towns = AD_LOCATION_GROUPS.find(
      (g) => g.label.startsWith("Towns"),
    )!.towns;
    const sorted = [...towns].sort((a, b) => a.localeCompare(b));
    expect(towns).toEqual(sorted);
  });

  it("city and regional groups are curated, not alphabetical", () => {
    // Nairobi first (it is the default), Kampala first (closest market).
    expect(KENYA_CITIES[0]).toBe("Nairobi");
    expect(REGIONAL_CITIES[0]).toBe("Kampala");
  });

  it("major cities are curated capital-first (Nairobi is the default)", () => {
    expect(KENYA_CITIES[0]).toBe("Nairobi");
    expect(KENYA_CITIES).toEqual(["Nairobi", "Mombasa", "Kisumu", "Nakuru", "Eldoret"]);
  });

  it("keeps the regional capitals for cross-border distributors", () => {
    for (const city of ["Kampala", "Dar es Salaam", "Lagos", "Accra"]) {
      expect(REGIONAL_CITIES).toContain(city);
      expect(AD_LOCATIONS).toContain(city);
    }
  });

  it("keeps every Kenyan town in the Kenya group, never mixed with regional ones", () => {
    for (const town of KENYA_TOWNS) {
      expect(REGIONAL_CITIES).not.toContain(town);
    }
  });
});

describe("Ad Manager renders the dropdown (no typing)", () => {
  const adTab = readFileSync(resolve(__dirname, "../components/AdManagerTab.tsx"), "utf8");

  it("imports the dataset and renders grouped options", () => {
    expect(adTab).toContain('from "../lib/kenyaTowns"');
    expect(adTab).toContain("AD_LOCATION_GROUPS.map");
    expect(adTab).toContain("<optgroup");
    expect(adTab).toContain("<option key={town} value={town}>");
  });

  it("no free-text location input survives anywhere in the wizard", () => {
    expect(adTab).not.toContain('placeholder="Town or area');
    // Exactly ONE location control exists — the dropdown's select. (The
    // select's own onChange also calls setLocation, so forbid the input,
    // not the setter.)
    const locationControls = adTab.split("value={location}").length - 1;
    expect(locationControls).toBe(1);
  });
});
