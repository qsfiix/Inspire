import { describe, expect, it } from "vitest";
import { careerPath } from "./careerPath";

describe("career links from the home page", () => {
  it("keeps German URLs unchanged", () => {
    expect(careerPath("de")).toBe("/berufe/");
    expect(careerPath("de", "informatiker-in-efz")).toBe("/beruf/informatiker-in-efz/");
  });

  for (const lang of ["fr", "it", "en", "uk"] as const) {
    it("uses the " + lang + " directory for both the listing and a career", () => {
      expect(careerPath(lang)).toBe("/" + lang + "/beruf/");
      expect(careerPath(lang, "informatiker-in-efz")).toBe("/" + lang + "/beruf/informatiker-in-efz/");
    });
  }
});
