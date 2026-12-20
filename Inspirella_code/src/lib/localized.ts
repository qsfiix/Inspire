import { LanguageCode } from "../types";

/**
 * Canonical helpers for multilingual product text.
 *
 * PRODUCT RULE (02_Product/Requirements/Modules Requirements.md - Language module):
 * - supported languages are en / de / fr / it / uk (Ukrainian: until a record has its own Ukrainian text it shows the English one);
 * - fallback to English only when a translation is absent;
 * - never display raw translation keys or `undefined` to the user.
 *
 * These helpers exist so that no screen has to repeat
 * `field[lang] || field.en` and no screen can crash on a partially
 * translated database record.
 */

export const SUPPORTED_LANGUAGES: LanguageCode[] = ["en", "de", "fr", "it", "uk"];

export function isLanguageCode(value: unknown): value is LanguageCode {
  return typeof value === "string" && (SUPPORTED_LANGUAGES as string[]).includes(value);
}

/**
 * Reads a localized text field safely.
 *
 * Accepts a plain string, a partial `Record<LanguageCode, string>` or anything
 * unexpected coming from a database row, and always returns a string.
 * Order: requested language -> English -> first available translation -> "".
 */
export function localizedText(
  field: string | Partial<Record<LanguageCode, string>> | null | undefined,
  lang: LanguageCode
): string {
  if (field === null || field === undefined) return "";
  if (typeof field === "string") return field;
  if (typeof field !== "object") return "";

  const requested = field[lang];
  if (typeof requested === "string" && requested.trim()) return requested;

  const english = field.en;
  if (typeof english === "string" && english.trim()) return english;

  for (const code of SUPPORTED_LANGUAGES) {
    const value = field[code];
    if (typeof value === "string" && value.trim()) return value;
  }

  return "";
}

/**
 * German-source rows (admissions, transitions, cantonal facts...) carry an optional Ukrainian translation:
 * Ukrainian users get it when it exists, everyone else (and Ukrainian users without it) the German original.
 */
export function inLang<T>(language: LanguageCode, de: T, uk?: T | null): T {
  return language === "uk" && uk ? uk : de;
}

/** Translations of a German-source row, by language (German stays in the row's own fields). */
export type Translations<S> = { en?: S; fr?: S; it?: S; uk?: S };

function hasValue(v: unknown): boolean {
  if (typeof v === "string") return v.trim().length > 0;
  if (Array.isArray(v)) return v.length > 0;
  return v !== null && v !== undefined;
}

/**
 * Picks one field of a German-source row (transitions, path-map stages) in the user's language.
 * Order: own translation -> English (French and Italian only) -> German original.
 * Ukrainian keeps its previous behaviour: Ukrainian text, else German.
 */
export function pickTr<D, T extends Translations<object>>(
  language: LanguageCode,
  de: D,
  item: T | null | undefined,
  key: keyof NonNullable<T["uk"]> & string
): D {
  if (language === "de" || !item) return de;
  const read = (lang: keyof Translations<object>): unknown => (item[lang] as Record<string, unknown> | undefined)?.[key];
  const own = read(language);
  if (hasValue(own)) return own as unknown as D;
  if (language === "fr" || language === "it") {
    const en = read("en");
    if (hasValue(en)) return en as unknown as D;
  }
  return de;
}

/**
 * Same as `localizedText` but for localized string arrays (e.g. skills, key facts).
 */
export function localizedList(
  field: string[] | Partial<Record<LanguageCode, string[]>> | null | undefined,
  lang: LanguageCode
): string[] {
  if (!field) return [];
  if (Array.isArray(field)) return field;
  if (typeof field !== "object") return [];

  const requested = field[lang];
  if (Array.isArray(requested) && requested.length > 0) return requested;

  const english = field.en;
  if (Array.isArray(english) && english.length > 0) return english;

  for (const code of SUPPORTED_LANGUAGES) {
    const value = field[code];
    if (Array.isArray(value) && value.length > 0) return value;
  }

  return [];
}

/**
 * Case-insensitive "does this localized field contain the query" check.
 * Used by catalogue search so that search never throws on missing translations.
 */
export function localizedMatches(
  field: string | Partial<Record<LanguageCode, string>> | null | undefined,
  lang: LanguageCode,
  query: string
): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return localizedText(field, lang).toLowerCase().includes(needle);
}
