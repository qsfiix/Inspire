import { describe, expect, it } from "vitest";
import { shortLinkTarget } from "./shortLinks";

describe("shortLinkTarget", () => {
  it("leads a profile link to the six questions with its source", () => {
    expect(shortLinkTarget("/tt")).toBe("/onboarding/?utm_source=tiktok&utm_medium=profile&utm_campaign=bio");
    expect(shortLinkTarget("/IG/")).toBe("/onboarding/?utm_source=instagram&utm_medium=profile&utm_campaign=bio");
  });
  it("keeps the language and the code of a single video", () => {
    expect(shortLinkTarget("/yt", "?lang=fr&utm_campaign=v45&utm_medium=video"))
      .toBe("/onboarding/?lang=fr&utm_campaign=v45&utm_medium=video&utm_source=youtube");
  });
  it("adds no source to /start and ignores every other address", () => {
    expect(shortLinkTarget("/start")).toBe("/onboarding/");
    for (const p of ["/", "/it/", "/fr", "/beruf/tt", "/constructor", "/__proto__"]) expect(shortLinkTarget(p)).toBeNull();
  });
});
