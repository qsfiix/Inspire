import type { LanguageCode } from "../../types";

/** German uses the original plural index and singular detail paths. */
export function careerPath(language: LanguageCode, slug?: string | null): string {
  const prefix = language === "de" ? "" : "/" + language;
  if (!slug) return prefix ? prefix + "/beruf/" : "/berufe/";
  return prefix + "/beruf/" + slug + "/";
}
