import { isSupabaseActive, getSupabase, fetchSupabaseConfig } from "../supabaseClient";
import { LocalMockDB } from "./localMockDB";
import {
  ResourceItem,
  Institution,
  Profession,
  LanguageCode,
  UserProfile,
  DataOrigin,
  TrackerGoal,
  TrackerChecklistItem,
  LearningPath,
  LearningPathStep,
  ProfessionFacts,
  AdmissionCondition,
  EducationProgram,
  AudienceFact,
  CantonStageFact,
  EducationNode,
  EducationTransition,
  TopicResource,
  TrainingCompany,
  ProfessionInstitutionLink,
  CantonalLink,
  RouteBackground,
  LanguageLevel,
  CefrLevel,
  SalaryBenchmark,
  ApprenticeWage,
  ProfessionTrait,
  ProfessionDetails
} from "../types";
import { OFF_RESOURCES, SWISS_INSTITUTIONS } from "../data";

let salaryBenchmarksCache: SalaryBenchmark[] | null = null;
let professionTraitsCache: Map<number, ProfessionTrait> | null = null;
import { normalizeCoordinates, normalizeId, normalizeText, normalizeUrl } from "../lib/validation";
import { isLanguageCode, SUPPORTED_LANGUAGES } from "../lib/localized";

/**
 * DataRepository is the single data access layer between features/engine and storage.
 *
 * DESIGN RATIONALE:
 * - Components never learn whether data came from Supabase, local cache or static seed.
 * - Every returned record is normalized and carries `dataOrigin`.
 *
 * HARD RULE (02_Product/Requirements/Trust and Data Requirements.md):
 * The adapter must never invent a value. If a canonical field is missing in the source
 * row it stays `undefined` and is listed in `incompleteFields`. If the *identity* of a
 * record is missing, the record is dropped rather than given a random ID.
 */

// ---------------------------------------------------------------------------
// Normalization primitives
// ---------------------------------------------------------------------------

/** Reads the first present value among several possible column spellings. */
const pick = (db: Record<string, any>, ...keys: string[]): unknown => {
  for (const key of keys) {
    const value = db?.[key];
    if (value !== undefined && value !== null && value !== "") return value;
  }
  return undefined;
};

const asNumber = (value: unknown): number | undefined => {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
};

const asBoolean = (value: unknown): boolean | undefined => {
  if (typeof value === "boolean") return value;
  if (value === "true" || value === "TRUE" || value === 1 || value === "1") return true;
  if (value === "false" || value === "FALSE" || value === 0 || value === "0") return false;
  return undefined;
};

const asStringArray = (value: unknown): string[] | undefined => {
  if (value === undefined || value === null) return undefined;
  if (Array.isArray(value)) {
    const items = value.map(item => normalizeText(item)).filter((v): v is string => Boolean(v));
    return items.length > 0 ? items : undefined;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    if (trimmed.startsWith("[")) {
      try {
        return asStringArray(JSON.parse(trimmed));
      } catch {
        // fall through to comma splitting
      }
    }
    const items = trimmed
      .split(",")
      .map(item => item.trim())
      .filter(Boolean);
    return items.length > 0 ? items : undefined;
  }
  return undefined;
};

const asMetadata = (value: unknown): Record<string, unknown> | undefined => {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  if (typeof value === "string" && value.trim().startsWith("{")) {
    try {
      const parsed = JSON.parse(value);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
    } catch {
      return undefined;
    }
  }
  return undefined;
};

/**
 * Normalizes a multilingual text column.
 *
 * A plain string is treated as a single known translation (English) instead of being
 * copied into all four languages: duplicating a German sentence into the `fr` slot
 * would be a fabricated translation, and `localizedText` already falls back safely.
 */
const asLocalizedText = (
  value: unknown
): Partial<Record<LanguageCode, string>> | undefined => {
  if (value === undefined || value === null) return undefined;

  if (typeof value === "object" && !Array.isArray(value)) {
    const source = value as Record<string, unknown>;
    const result: Partial<Record<LanguageCode, string>> = {};
    for (const code of SUPPORTED_LANGUAGES) {
      const text = normalizeText(source[code]);
      if (text) result[code] = text;
    }
    return Object.keys(result).length > 0 ? result : undefined;
  }

  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    if (trimmed.startsWith("{")) {
      try {
        return asLocalizedText(JSON.parse(trimmed));
      } catch {
        // not JSON - treat as a single translation below
      }
    }
    return { en: trimmed };
  }

  return undefined;
};

/**
 * Picks a localized text field, trying each base name in order and returning
 * the first one that yields any translation at all.
 *
 * Two source conventions exist across imports and the current Supabase schema:
 * - suffixed columns per language (`title_en`, `title_de`, `title_fr`, `title_it`) -
 *   this is how the live `institutions`/`resources`/`professions` tables store
 *   multilingual text;
 * - a single column holding either a nested `{en, de, fr, it}` object or one
 *   plain string (handled by `asLocalizedText`) - kept for static/legacy rows.
 *
 * Order base names from the most language-complete field to the least: the
 * first base name with ANY translation wins outright, so a fuller field
 * (e.g. `summary_de/fr/it/en`) should be listed before a partial one
 * (e.g. `description_de` only).
 */
const pickLocalizedText = (
  db: Record<string, any>,
  ...baseNames: string[]
): Partial<Record<LanguageCode, string>> | undefined => {
  for (const base of baseNames) {
    const suffixed: Partial<Record<LanguageCode, string>> = {};
    for (const code of SUPPORTED_LANGUAGES) {
      const text = normalizeText(db?.[`${base}_${code}`]);
      if (text) suffixed[code] = text;
    }
    if (Object.keys(suffixed).length > 0) return suffixed;

    const bare = asLocalizedText(db?.[base]);
    if (bare) return bare;
  }
  return undefined;
};

/**
 * Picks a single best-available string for fields that are not localized in
 * the product model (currently only `Institution.title`). Prefers English,
 * then the other supported languages via suffixed columns, then a plain
 * column - never mixes languages within one call, just picks one source.
 */
const pickPlainText = (db: Record<string, any>, ...baseNames: string[]): string | undefined => {
  for (const base of baseNames) {
    for (const code of SUPPORTED_LANGUAGES) {
      const text = normalizeText(db?.[`${base}_${code}`]);
      if (text) return text;
    }
    const bare = normalizeText(db?.[base]);
    if (bare) return bare;
  }
  return undefined;
};

const asLocalizedList = (
  value: unknown
): Partial<Record<LanguageCode, string[]>> | undefined => {
  if (value === undefined || value === null) return undefined;

  if (Array.isArray(value)) {
    const items = asStringArray(value);
    return items ? { en: items } : undefined;
  }

  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.startsWith("{")) {
      try {
        return asLocalizedList(JSON.parse(trimmed));
      } catch {
        // fall through
      }
    }
    const items = asStringArray(trimmed);
    return items ? { en: items } : undefined;
  }

  if (typeof value === "object") {
    const source = value as Record<string, unknown>;
    const result: Partial<Record<LanguageCode, string[]>> = {};
    for (const code of SUPPORTED_LANGUAGES) {
      const items = asStringArray(source[code]);
      if (items) result[code] = items;
    }
    return Object.keys(result).length > 0 ? result : undefined;
  }

  return undefined;
};

/** Collects the canonical fields that were absent, so the UI can lower confidence. */
const collectMissing = (record: Record<string, unknown>, fields: string[]): string[] =>
  fields.filter(field => record[field] === undefined);

/**
 * True when `value` is a well-formed UUID string.
 *
 * `tracker_goals.id`/`tracker_items.id` are `uuid` columns, so client-generated
 * ids must actually be UUIDs (see `crypto.randomUUID()` in TrackerSystem.tsx).
 * Used defensively before syncing trackers to Supabase, so a browser holding
 * pre-UUID-fix localStorage data degrades to local-only rather than erroring.
 */
const isValidUuid = (value: string): boolean =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

/**
 * `tracker_goals.category` (DB CHECK) allows education/habit/language/career/
 * health/productivity/other - "sport" (a value the product UI offers) is not
 * one of them. Map both directions rather than silently failing the write or
 * losing the distinction on read.
 */
const toDbTrackerCategory = (category: TrackerGoal["category"]): string =>
  category === "sport" ? "health" : category;

const fromDbTrackerCategory = (value: unknown): TrackerGoal["category"] => {
  if (
    value === "education" ||
    value === "habit" ||
    value === "health" ||
    value === "productivity" ||
    value === "other"
  ) {
    return value;
  }
  // "language"/"career" are valid in the DB but have no direct app category yet.
  return "other";
};

/** `tracker_items.frequency` (DB CHECK) allows once/daily/weekly/monthly/custom; the product UI only offers daily/weekly. */
const fromDbTrackerFrequency = (value: unknown): TrackerChecklistItem["frequency"] =>
  value === "weekly" ? "weekly" : "daily";

const ITEM_KINDS = ["task", "schnupper", "interview", "deadline", "document", "application"];
const APP_STATUSES = ["planned", "sent", "interview", "offer", "rejected", "declined"];

/** Date, note and the tracker-v2 fields of an item. due_at/description are real columns, the rest lives in metadata. */
const itemExtrasToDb = (item: TrackerChecklistItem) => ({
  due_at: item.dueAt ? `${item.dueAt}T12:00:00Z` : null,
  description: item.note || null,
  metadata: {
    ...(item.stepId ? { step_id: item.stepId } : {}),
    ...(item.kind ? { kind: item.kind } : {}),
    ...(item.parentId ? { parent_id: item.parentId } : {}),
    ...(item.firm ? { firm: item.firm } : {}),
    ...(item.appStatus ? { app_status: item.appStatus } : {}),
    ...(item.rating ? { rating: item.rating } : {}),
    ...(item.wouldApply !== undefined ? { would_apply: item.wouldApply } : {})
  }
});

const itemExtrasFromDb = (row: any): Partial<TrackerChecklistItem> => {
  const m = row.metadata ?? {};
  const firm = m.firm && typeof m.firm.name === "string" ? { id: m.firm.id ?? undefined, name: m.firm.name, url: m.firm.url ?? undefined } : undefined;
  return {
    dueAt: typeof row.due_at === "string" ? row.due_at.slice(0, 10) : undefined,
    note: normalizeText(row.description) ?? undefined,
    kind: ITEM_KINDS.includes(m.kind) ? m.kind : undefined,
    parentId: normalizeId(m.parent_id) ?? undefined,
    firm,
    appStatus: APP_STATUSES.includes(m.app_status) ? m.app_status : undefined,
    rating: typeof m.rating === "number" ? m.rating : undefined,
    wouldApply: typeof m.would_apply === "boolean" ? m.would_apply : undefined
  };
};

/** Same rule as goalProgress() in lib/trackerOps: sub-tasks and board entries do not count on their own. */
const calculateTrackerProgress = (items: Pick<TrackerChecklistItem, "completed" | "parentId" | "kind">[]): number => {
  const top = items.filter(i => !i.parentId && i.kind !== "application");
  if (top.length === 0) return 0;
  return Math.round((top.filter(i => i.completed).length / top.length) * 100);
};

// ---------------------------------------------------------------------------
// Row adapters. Each returns `null` when the row has no usable identity.
// ---------------------------------------------------------------------------

const INSTITUTION_QUALITY_FIELDS = ["category", "coordinates", "canton", "website", "description"];

export const parseDbInstitution = (db: Record<string, any>): Institution | null => {
  const id = normalizeId(pick(db, "id", "institution_id", "slug"));
  // `Institution.title` is a single (non-localized) string in the product model.
  // Prefer a real title column (title_en/de/fr/it) over the shorter `name`,
  // which reads more like an internal label in the current schema.
  const title = pickPlainText(db, "title", "name", "institution_name");

  // Identity validation first: no stable ID or no usable title means no record.
  if (!id || !title) return null;

  const rawCoordinates = pick(db, "coordinates");
  let coordinates = undefined;
  if (Array.isArray(rawCoordinates) && rawCoordinates.length === 2) {
    coordinates = normalizeCoordinates(asNumber(rawCoordinates[0]), asNumber(rawCoordinates[1]));
  }
  if (!coordinates) {
    coordinates = normalizeCoordinates(
      asNumber(pick(db, "longitude", "lng", "lon")),
      asNumber(pick(db, "latitude", "lat"))
    );
  }

  const institution: Institution = {
    id,
    title,
    category: normalizeText(pick(db, "category", "institution_type", "type", "institution_group")),
    subgroup: normalizeText(pick(db, "subgroup", "institution_subgroup")),
    coordinates,
    canton: normalizeText(pick(db, "canton", "region")),
    // `summary_*` has full en/de/fr/it coverage in the live schema; `description_de`
    // and `overview_de` are German-only fallbacks (localizedText() falls back to
    // whichever language is present rather than showing nothing).
    description: pickLocalizedText(db, "summary", "description", "overview"),
    website: normalizeUrl(pick(db, "website", "web_url", "website_url", "official_homepage_url")),
    email: normalizeText(pick(db, "email", "contact_email")),
    phone: normalizeText(pick(db, "phone", "contact_phone")),
    address: normalizeText(pick(db, "address", "formatted_address", "street_address")),
    imageUrl: normalizeUrl(pick(db, "imageUrl", "image_url", "logo_url")),
    imageAttribution: normalizeText(pick(db, "imageAttribution", "image_attribution", "logo_attribution")),
    admissionRequirements: pickLocalizedText(
      db,
      "admissionRequirements",
      "admission_requirements",
      "admissions_summary"
    ),
    profile: pickLocalizedText(db, "institution_profile"),
    languageEnvironment: pickLocalizedText(db, "language_environment"),
    studentLife: pickLocalizedText(db, "student_life"),
    housingNotes: pickLocalizedText(db, "housing_notes"),
    applicationNotes: pickLocalizedText(db, "application_notes"),
    status: normalizeText(pick(db, "status", "verification_status")),
    verified: asBoolean(pick(db, "verified", "is_verified")),
    rating: asNumber(pick(db, "rating", "data_confidence_score")),
    establishedYear: asNumber(pick(db, "establishedYear", "established_year")),
    studentCount: asNumber(pick(db, "studentCount", "student_count")),
    cantonalLanguage: normalizeText(
      pick(db, "cantonalLanguage", "cantonal_language", "languages_of_instruction")
    ),
    tags: asStringArray(pick(db, "tags")),
    isPublic: asBoolean(pick(db, "isPublic", "is_public")),
    degreeLevels: asStringArray(pick(db, "degreeLevels", "degree_levels")),
    customMetadata: asMetadata(pick(db, "customMetadata", "custom_metadata")),
    dataOrigin: "cloud"
  };

  const incompleteFields = collectMissing(
    institution as unknown as Record<string, unknown>,
    INSTITUTION_QUALITY_FIELDS
  );
  if (incompleteFields.length > 0) institution.incompleteFields = incompleteFields;

  return institution;
};

const RESOURCE_QUALITY_FIELDS = ["category", "description", "country"];

export const parseDbResource = (db: Record<string, any>): ResourceItem | null => {
  const id = normalizeId(pick(db, "id", "resource_id", "slug"));
  const title = pickLocalizedText(db, "title", "name");
  const url = normalizeUrl(pick(db, "url", "resource_url", "link", "official_url"));

  // A resource without an identity, a title or a reachable official link has no
  // product value and must not appear as a trusted choice.
  if (!id || !title || !url) return null;

  const resource: ResourceItem = {
    id,
    title,
    description: pickLocalizedText(db, "summary", "description"),
    category: normalizeText(pick(db, "category", "resource_type")),
    url,
    country: normalizeText(pick(db, "country", "country_code")),
    status: normalizeText(pick(db, "status", "verification_status")),
    verified: asBoolean(pick(db, "verified", "is_verified")),
    rating: asNumber(pick(db, "rating")),
    tags: asStringArray(pick(db, "tags")),
    isFederal: asBoolean(pick(db, "isFederal", "is_federal")),
    lastUpdated: normalizeText(pick(db, "lastUpdated", "last_updated", "last_verified_at")),
    clicksCount: asNumber(pick(db, "clicksCount", "clicks_count")),
    accessCost: normalizeText(pick(db, "accessCost", "access_cost", "price_type")),
    customMetadata: asMetadata(pick(db, "customMetadata", "custom_metadata")),
    dataOrigin: "cloud"
  };

  const incompleteFields = collectMissing(
    resource as unknown as Record<string, unknown>,
    RESOURCE_QUALITY_FIELDS
  );
  if (incompleteFields.length > 0) resource.incompleteFields = incompleteFields;

  return resource;
};

/**
 * Only the columns parseDbProfession reads. `select=*` also shipped translation_meta, long_description_*
 * and other unused text, roughly a third of the 7.5 MB payload. Every name listed here must exist in
 * the table, or PostgREST rejects the whole request.
 */
const PROFESSION_TEXT = ["title", "summary", "description", "education_notes", "target_group", "daily_work_context", "typical_workplace", "admission_reality", "progression_notes"];
const PROFESSION_COLUMNS = [
  "id", "code", "profession_category_id", "sector", "verification_status", "profession_type", "isco_group", "isco_confidence",
  ...PROFESSION_TEXT.flatMap(base => SUPPORTED_LANGUAGES.map(code => `${base}_${code}`))
].join(",");

/**
 * What the matching engine and the pickers need: titles, level, field, and one German text per quality check
 * (their presence feeds the completeness score). The full record is ~20 times larger.
 */
const PROFESSION_LITE_COLUMNS = [
  "id", "code", "profession_category_id", "sector", "verification_status", "profession_type",
  ...SUPPORTED_LANGUAGES.map(code => `title_${code}`), "summary_de", "education_notes_de"
].join(",");

const inAllLanguages = (...bases: string[]) => bases.flatMap(base => SUPPORTED_LANGUAGES.map(code => `${base}_${code}`));

/** Only the columns parseDbInstitution / parseDbResource / parseDbLearningPath(Step) read, never translation_meta. */
const INSTITUTION_COLUMNS = [
  "id", "slug", "name", "institution_group", "institution_subgroup", "longitude", "latitude", "canton", "website_url",
  "official_homepage_url", "email", "phone", "formatted_address", "street_address", "logo_url", "logo_attribution",
  "verification_status", "is_public",
  ...inAllLanguages("title", "summary", "description", "overview", "admissions_summary", "institution_profile",
    "language_environment", "student_life", "housing_notes", "application_notes")
].join(",");
const RESOURCE_COLUMNS = [
  "id", "slug", "resource_category_id", "resource_type", "official_url", "country_code", "verification_status",
  "last_verified_at", "price_type",
  ...inAllLanguages("title", "name", "summary", "description")
].join(",");
const PATH_COLUMNS = [
  "id", "code", "path_type", "goal_type", "target_profession_id", "entry_level_code", "exit_level_code",
  ...inAllLanguages("outcome_title", "title", "name", "summary", "description", "short_description", "long_description")
].join(",");
const STEP_COLUMNS = [
  "id", "learning_path_id", "step_order", "step_type", "official_url", "is_optional", "parent_step_id", "hook", "hook_topic",
  ...inAllLanguages("title", "summary", "description", "long_description", "details", "recommended_timeline")
].join(",");

const PROFESSION_QUALITY_FIELDS =["category", "description", "educationRequired", "salaryCHF"];

export const parseDbProfession = (db: Record<string, any>): Profession | null => {
  const id = normalizeId(pick(db, "id", "profession_id", "slug"));
  const title = pickLocalizedText(db, "title", "name");

  if (!id || !title) return null;

  const profession: Profession = {
    id,
    title,
    description: pickLocalizedText(db, "summary", "description"),
    category: normalizeText(pick(db, "category", "profession_category", "sector")),
    // No numeric salary column exists in the live schema (only free-text
    // `salary_notes_de`); stays undefined rather than parsed out of prose.
    salaryCHF: asNumber(pick(db, "salaryCHF", "salary_chf", "salary_range_median")),
    outlook: normalizeText(pick(db, "outlook")),
    educationRequired: pickLocalizedText(db, "educationRequired", "education_required", "education_notes"),
    targetGroup: pickLocalizedText(db, "target_group"),
    dailyWorkContext: pickLocalizedText(db, "daily_work_context"),
    typicalWorkplace: pickLocalizedText(db, "typical_workplace"),
    admissionReality: pickLocalizedText(db, "admission_reality"),
    progressionNotes: pickLocalizedText(db, "progression_notes"),
    status: normalizeText(pick(db, "status", "verification_status")),
    verified: asBoolean(pick(db, "verified", "is_verified")),
    demandLevel: normalizeText(pick(db, "demandLevel", "demand_level")),
    growthRatePct: asNumber(pick(db, "growthRatePct", "growth_rate_pct")),
    avgWorkHoursWeekly: asNumber(pick(db, "avgWorkHoursWeekly", "avg_work_hours_weekly")),
    flexibilityScore: asNumber(pick(db, "flexibilityScore", "flexibility_score")),
    skillsRequired: asLocalizedList(pick(db, "skillsRequired", "skills_required")),
    industries: asStringArray(pick(db, "industries")),
    isApprenticeshipPath: asBoolean(
      pick(db, "isApprenticeshipPath", "is_apprenticeship_path", "isApprenticesPath")
    ),
    professionType: normalizeText(pick(db, "professionType", "profession_type")),
    code: normalizeText(pick(db, "code")),
    iscoGroup: normalizeText(pick(db, "isco_group")),
    iscoConfidence: normalizeText(pick(db, "isco_confidence")),
    customMetadata: asMetadata(pick(db, "customMetadata", "custom_metadata")),
    dataOrigin: "cloud"
  };

  const incompleteFields = collectMissing(
    profession as unknown as Record<string, unknown>,
    PROFESSION_QUALITY_FIELDS
  );
  if (incompleteFields.length > 0) profession.incompleteFields = incompleteFields;

  return profession;
};

export const parseDbLearningPathStep = (db: Record<string, any>): LearningPathStep | null => {
  const id = normalizeId(pick(db, "id"));
  const title = pickLocalizedText(db, "title", "name");
  if (!id || !title) return null;

  return {
    id,
    title,
    description: pickLocalizedText(db, "summary", "description", "long_description", "details"),
    timeframe: pickLocalizedText(db, "recommended_timeline"),
    order: asNumber(pick(db, "step_order")),
    stepType: normalizeText(pick(db, "step_type")),
    officialUrl: normalizeUrl(pick(db, "official_url")),
    isOptional: asBoolean(pick(db, "is_optional")),
    parentStepId: normalizeId(pick(db, "parent_step_id")) ?? undefined,
    hook: normalizeText(pick(db, "hook")),
    hookTopic: normalizeText(pick(db, "hook_topic"))
  };
};

/**
 * A concrete route toward an outcome (e.g. "become_software_engineer"),
 * connected to `learning_path_steps` via `stepsByPath` (keyed by
 * `learning_path_id`, pre-grouped by the caller since Supabase doesn't
 * nest child rows for us).
 */
export const parseDbLearningPath = (
  db: Record<string, any>,
  stepsByPath: Map<string, LearningPathStep[]>
): LearningPath | null => {
  const id = normalizeId(pick(db, "id"));
  const title = pickLocalizedText(db, "outcomeTitle", "outcome_title", "title", "name");
  if (!id || !title) return null;

  return {
    id,
    code: normalizeText(pick(db, "code")),
    title,
    description: pickLocalizedText(db, "summary", "description", "short_description", "long_description"),
    pathType: normalizeText(pick(db, "pathType", "path_type", "goal_type")),
    targetProfessionId: normalizeId(pick(db, "targetProfessionId", "target_profession_id")) ?? undefined,
    entryLevelCode: normalizeText(pick(db, "entry_level_code")),
    exitLevelCode: normalizeText(pick(db, "exit_level_code")),
    steps: stepsByPath.get(id) ?? [],
    dataOrigin: "cloud"
  };
};

/** Tags bundled seed data so the UI can tell it apart from live records. */
const withOrigin = <T extends { dataOrigin?: DataOrigin }>(records: T[], origin: DataOrigin): T[] =>
  records.map(record => (record.dataOrigin ? record : { ...record, dataOrigin: origin }));

const parseRows = <T>(rows: unknown, adapter: (row: Record<string, any>) => T | null): T[] => {
  if (!Array.isArray(rows)) return [];
  return rows
    .map(row => (row && typeof row === "object" ? adapter(row as Record<string, any>) : null))
    .filter((record): record is T => record !== null);
};

/**
 * PostgREST caps an unranged `.select()` at a server-side default (1000 rows
 * on this project) - rows past that are silently dropped, no error. Tables
 * like `profession_institutions` and `learning_path_steps` are expected to
 * keep growing well past that over the life of the project, so any bulk read
 * of them must paginate rather than trust a single `.select()` to return
 * everything. Pass the same query builder each call needs via `queryFactory`
 * since a Supabase query builder can only be awaited once.
 */
/**
 * `professions`/`resources` carry their category as a foreign key
 * (`profession_category_id`, `resource_category_id`), while the parsers read a
 * plain `category` value. Without this lookup the filter chips were fed only by
 * the legacy free-text `sector` column (set on ~14 of 400+ professions), so the
 * category filters showed just a handful of entries.
 */
export const withLookupCategory = (
  rows: any[],
  fkColumn: string,
  codesById: Map<string, string>
): any[] =>
  rows.map(row => {
    const code = row && typeof row === "object" ? codesById.get(row[fkColumn]) : undefined;
    return code ? { ...row, category: code } : row;
  });

/** Active rows of a small reference table, or [] when Supabase is off or the read fails. */
const loadActiveRows = async (table: string): Promise<any[]> => {
  await fetchSupabaseConfig();
  if (!isSupabaseActive()) return [];
  try {
    const { data, error } = await fetchAllRows(() => getSupabase().from(table).select("*").eq("is_active", true).order("code", { ascending: true }));
    return !error && Array.isArray(data) ? data : [];
  } catch (err) {
    console.warn(`Failed to load ${table}`, err);
    return [];
  }
};

const fetchCodeLookup = async (table: string): Promise<Map<string, string>> => {
  const codes = new Map<string, string>();
  try {
    const { data, error } = await getSupabase().from(table).select("id, code");
    if (!error && Array.isArray(data)) {
      for (const row of data) if (row?.id && row?.code) codes.set(String(row.id), String(row.code));
    }
  } catch (err) {
    console.warn(`Failed to load category lookup '${table}'`, err);
  }
  return codes;
};

// Pages stay well under the anonymous role's 3 s statement timeout: profession rows carry texts in five
// languages (~4 KB each), and several tables load at once. A timed-out page is retried smaller (halved down
// to 50 rows) with a growing wait before giving up (Dec 2026: visitors hit about one timeout an hour at 400).
const PAGE_SIZE = 200;
const fetchAllRows =async (queryFactory: () => PromiseLike<{ data: any[] | null; error: any }>, pageSize = PAGE_SIZE) => {
  const rows: any[] = [];
  let size = pageSize;
  let offset = 0;
  let attempt = 0;
  for (;;) {
    const { data, error } = await (queryFactory() as any).range(offset, offset + size - 1);
    if (error) {
      if (attempt >= 4) return { data: rows, error };
      attempt++;
      size = Math.max(50, Math.floor(size / 2));
      await new Promise(r => setTimeout(r, 500 * attempt));
      continue;
    }
    attempt = 0;
    const page = Array.isArray(data) ? data : [];
    rows.push(...page);
    if (page.length < size) break;
    offset += size;
  }
  return { data: rows, error: null };
};

/**
 * Several parts of one page ask for the same table at the same moment: they share a single download.
 * An empty answer (failed or switched-off database) is not kept, so the next caller tries again.
 */
const SHARED_TTL_MS = 5 * 60_000;
const shared = new Map<string, { at: number; promise: Promise<any[]> }>();
const loadShared = <T>(key: string, load: () => Promise<T[]>): Promise<T[]> => {
  const hit = shared.get(key);
  if (hit && Date.now() - hit.at < SHARED_TTL_MS) return hit.promise as Promise<T[]>;
  const promise = load();
  shared.set(key, { at: Date.now(), promise });
  const drop = () => { if (shared.get(key)?.promise === promise) shared.delete(key); };
  promise.then(rows => { if (rows.length === 0) drop(); }, drop);
  return promise;
};

/** Paths with their steps, for the given filter. Micro steps hang under their phase instead of being flat steps. */
const loadPaths = async (filter: (query: any) => any): Promise<LearningPath[]> => {
  await fetchSupabaseConfig();
  if (!isSupabaseActive()) return [];
  try {
    const supabase = getSupabase();
    const pathsRes = await fetchAllRows(() => filter(supabase.from("learning_paths").select(PATH_COLUMNS).eq("is_active", true)).order("id", { ascending: true }));
    if (pathsRes.error || pathsRes.data.length === 0) return [];
    const ids = pathsRes.data.map(p => p.id);
    const stepsRes = await fetchAllRows(() =>
      supabase.from("learning_path_steps").select(STEP_COLUMNS).in("learning_path_id", ids).order("step_order", { ascending: true }).order("id", { ascending: true })
    );
    if (stepsRes.error) return [];

    const stepsByPath = new Map<string, LearningPathStep[]>();
    for (const row of parseRows(stepsRes.data, r => ({ row: r, step: parseDbLearningPathStep(r) }))) {
      if (!row.step) continue;
      const pathId = normalizeId(row.row.learning_path_id);
      if (!pathId) continue;
      const list = stepsByPath.get(pathId) ?? [];
      list.push(row.step);
      stepsByPath.set(pathId, list);
    }
    for (const [pathId, list] of stepsByPath) {
      if (!list.some(s => s.parentStepId)) continue;
      const phases = list.filter(s => !s.parentStepId);
      const byId = new Map(phases.map(p => [p.id, p]));
      for (const s of list) {
        if (!s.parentStepId) continue;
        const parent = byId.get(s.parentStepId);
        if (parent) (parent.substeps ??= []).push(s);
      }
      for (const p of phases) p.substeps?.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
      stepsByPath.set(pathId, phases);
    }
    return parseRows(pathsRes.data, row => parseDbLearningPath(row, stepsByPath));
  } catch (err) {
    console.warn("Failed to load learning paths from Supabase", err);
    return [];
  }
};

// ---------------------------------------------------------------------------
// Repository
// ---------------------------------------------------------------------------

export const DataRepository = {
  // Profiles (cloud-first for authenticated users, local for guests)
  //
  // SCHEMA NOTE (verified live 2026-09-12): `profiles` does not carry
  // `interests`/`goals`/`language`/`onboarding_complete`/`preferred_canton`/
  // `target_language_region` as columns. Interests and goals are normalized
  // into `profile_interests`/`profile_goals` (one row per slug); target
  // canton/language are `profile_target_cantons`/`profile_target_languages`
  // (one row per preference, ordered by `priority` - the app currently only
  // models a single value for each, so we read/write the top-priority row).
  // `profiles` itself uses `full_name`, `interface_language_code`, and a
  // status+timestamp pair (`onboarding_status`/`onboarding_completed_at`)
  // instead of a boolean.
  getProfile: async (): Promise<UserProfile | null> => {
    await fetchSupabaseConfig();
    const localProfile = LocalMockDB.getProfile();

    if (isSupabaseActive()) {
      try {
        const supabase = getSupabase();
        const { data: userData, error: userError } = await supabase.auth.getUser();

        if (!userError && userData?.user) {
          const uid = userData.user.id;
          const [profileRes, interestsRes, goalsRes, targetLangRes, targetCantonRes] = await Promise.all([
            supabase.from("profiles").select("*").eq("id", uid).maybeSingle(),
            supabase.from("profile_interests").select("interest_slug").eq("profile_id", uid),
            supabase.from("profile_goals").select("goal_slug").eq("profile_id", uid),
            supabase
              .from("profile_target_languages")
              .select("language_code")
              .eq("profile_id", uid)
              .order("priority", { ascending: true })
              .limit(1),
            supabase
              .from("profile_target_cantons")
              .select("canton_code")
              .eq("profile_id", uid)
              .order("priority", { ascending: true })
              .limit(1)
          ]);

          const data = profileRes.data;
          if (!profileRes.error && data) {
            const language = isLanguageCode(data.interface_language_code)
              ? data.interface_language_code
              : localProfile?.language ?? "en";

            return {
              id: uid,
              name: normalizeText(data.full_name) ?? localProfile?.name ?? "",
              email:
                normalizeText(data.email) ??
                localProfile?.email ??
                normalizeText(userData.user.email) ??
                "",
              interests:
                asStringArray((interestsRes.data ?? []).map((r: any) => r.interest_slug)) ??
                localProfile?.interests ??
                [],
              goals:
                asStringArray((goalsRes.data ?? []).map((r: any) => r.goal_slug)) ??
                localProfile?.goals ??
                [],
              currentStage:
                normalizeText(data.current_stage) ?? localProfile?.currentStage ?? "",
              language,
              onboardingComplete:
                data.onboarding_status === "completed" || Boolean(localProfile?.onboardingComplete),
              createdAt:
                normalizeText(data.created_at) ??
                localProfile?.createdAt ??
                new Date().toISOString(),
              isGuest: false,
              avatarUrl: normalizeUrl(data.avatar_url) ?? localProfile?.avatarUrl,
              bio: normalizeText(data.bio) ?? localProfile?.bio,
              updatedAt: normalizeText(data.updated_at),
              preferredCanton:
                normalizeText(targetCantonRes.data?.[0]?.canton_code) ?? localProfile?.preferredCanton,
              targetLanguageRegion:
                normalizeText(targetLangRes.data?.[0]?.language_code) ??
                localProfile?.targetLanguageRegion,
              syncState: "cloud"
            };
          }
        }
      } catch (e) {
        console.warn("Failed fetching profile from Supabase", e);
      }
    }

    if (localProfile) {
      localProfile.syncState = "local";
    }
    return localProfile;
  },

  saveProfile: async (profile: UserProfile) => {
    await fetchSupabaseConfig();

    // Always keep a local copy for instant load and offline continuity.
    LocalMockDB.saveProfile(profile);

    if (isSupabaseActive() && !profile.isGuest) {
      try {
        const supabase = getSupabase();
        const { data: userData, error: userError } = await supabase.auth.getUser();

        if (!userError && userData?.user) {
          const uid = userData.user.id;

          await supabase.from("profiles").upsert({
            id: uid,
            email: profile.email || userData.user.email,
            full_name: profile.name,
            interface_language_code: profile.language,
            current_stage: profile.currentStage || null,
            onboarding_status: profile.onboardingComplete ? "completed" : "pending",
            onboarding_completed_at: profile.onboardingComplete ? new Date().toISOString() : null,
            avatar_url: profile.avatarUrl ?? null,
            bio: profile.bio ?? null,
            is_guest: false,
            updated_at: new Date().toISOString()
          });

          // Child preference tables have no stable id from the client side,
          // so a full replace-per-save is the simplest correct sync for a
          // flat client-side list/single-value model. RLS on these tables
          // (`*_all_own`) requires profile_id = auth.uid(), matching `uid`.
          await supabase.from("profile_interests").delete().eq("profile_id", uid);
          if (profile.interests.length > 0) {
            await supabase.from("profile_interests").insert(
              profile.interests.map(slug => ({ profile_id: uid, interest_slug: slug }))
            );
          }

          await supabase.from("profile_goals").delete().eq("profile_id", uid);
          if (profile.goals.length > 0) {
            await supabase.from("profile_goals").insert(
              profile.goals.map(slug => ({ profile_id: uid, goal_slug: slug }))
            );
          }

          await supabase.from("profile_target_languages").delete().eq("profile_id", uid);
          if (profile.targetLanguageRegion) {
            await supabase.from("profile_target_languages").insert({
              profile_id: uid,
              language_code: profile.targetLanguageRegion
            });
          }

          await supabase.from("profile_target_cantons").delete().eq("profile_id", uid);
          if (profile.preferredCanton) {
            await supabase.from("profile_target_cantons").insert({
              profile_id: uid,
              canton_code: profile.preferredCanton
            });
          }
        }
      } catch (e) {
        console.warn("Failed syncing profile to Supabase", e);
      }
    }
  },

  // Route background (permit, language levels, diploma, goal) - the facts that decide
  // which route fits a user. Tables `profile_background` + `profile_language_levels`
  // (RLS: owner only). Guests stay local-only. Sensitive fields (citizenship, residence
  // status) leave the device only when the user has given explicit consent
  // (`sensitiveDataConsentAt`); without it the cloud row keeps them empty.
  getRouteBackground: async (): Promise<RouteBackground> => {
    await fetchSupabaseConfig();
    const local: RouteBackground = LocalMockDB.getRouteBackground() ?? { languageLevels: [] };

    if (isSupabaseActive()) {
      try {
        const supabase = getSupabase();
        const { data: userData, error: userError } = await supabase.auth.getUser();
        if (!userError && userData?.user) {
          const uid = userData.user.id;
          const [bgRes, langRes] = await Promise.all([
            supabase.from("profile_background").select("*").eq("profile_id", uid).maybeSingle(),
            supabase.from("profile_language_levels").select("*").eq("profile_id", uid)
          ]);
          if (!bgRes.error && !langRes.error) {
            const r: any = bgRes.data;
            const num = (v: unknown) => (typeof v === "number" ? v : v == null ? undefined : Number(v));
            const cloud: RouteBackground = {
              // Sensitive values are kept on the device if the cloud copy is empty.
              citizenshipCountryCodes: r?.citizenship_country_codes?.length
                ? r.citizenship_country_codes
                : local.citizenshipCountryCodes,
              residenceStatus: r?.residence_status ?? local.residenceStatus,
              plannedArrivalDate: r?.planned_arrival_date ?? undefined,
              arrivedInSwitzerlandYear: r?.arrived_in_switzerland_year ?? undefined,
              birthYear: r?.birth_year ?? undefined,
              swissSchoolingYears: r?.swiss_schooling_years ?? undefined,
              highestEducation: r?.highest_education_code ?? undefined,
              highestEducationCountryCode: r?.highest_education_country_code ?? undefined,
              diplomaRecognitionStatus: r?.diploma_recognition_status ?? undefined,
              workExperienceYears: num(r?.work_experience_years),
              targetLevel: r?.target_level_code ?? undefined,
              targetStartYear: r?.target_start_year ?? undefined,
              studyModePreference: r?.study_mode_preference ?? undefined,
              financingPlan: r?.financing_plan ?? undefined,
              sensitiveDataConsentAt: r?.sensitive_data_consent_at ?? local.sensitiveDataConsentAt,
              livesInSwitzerland:
                typeof r?.notes?.lives_in_switzerland === "boolean"
                  ? r.notes.lives_in_switzerland
                  : local.livesInSwitzerland,
              targetProfessionId:
                typeof r?.notes?.target_profession_id === "string" ? r.notes.target_profession_id : local.targetProfessionId,
              targetInstitutionId:
                typeof r?.notes?.target_institution_id === "string" ? r.notes.target_institution_id : local.targetInstitutionId,
              languageLevels: (langRes.data ?? []).map((l: any): LanguageLevel => ({
                languageCode: l.language_code,
                level: l.cefr_level as CefrLevel,
                certificateName: l.certificate_name ?? undefined,
                certificateYear: l.certificate_year ?? undefined,
                isSelfAssessed: Boolean(l.is_self_assessed)
              }))
            };
            return cloud;
          }
        }
      } catch (e) {
        console.warn("Failed fetching route background from Supabase", e);
      }
    }
    return local;
  },

  saveRouteBackground: async (bg: RouteBackground): Promise<void> => {
    await fetchSupabaseConfig();
    // Local copy always holds everything, including sensitive fields.
    LocalMockDB.saveRouteBackground(bg);
    // Let every engine instance (route card, My Path, advisor report) recompute.
    if (typeof window !== "undefined") window.dispatchEvent(new Event("inspirella:route-changed"));

    if (!isSupabaseActive()) return;
    try {
      const supabase = getSupabase();
      const { data: userData, error: userError } = await supabase.auth.getUser();
      if (userError || !userData?.user) return;
      const uid = userData.user.id;
      const consented = Boolean(bg.sensitiveDataConsentAt);

      const { error } = await supabase.from("profile_background").upsert({
        profile_id: uid,
        citizenship_country_codes: consented ? bg.citizenshipCountryCodes ?? [] : [],
        residence_status: consented ? bg.residenceStatus ?? null : null,
        planned_arrival_date: bg.plannedArrivalDate ?? null,
        arrived_in_switzerland_year: bg.arrivedInSwitzerlandYear ?? null,
        birth_year: bg.birthYear ?? null,
        swiss_schooling_years: bg.swissSchoolingYears ?? null,
        highest_education_code: bg.highestEducation ?? null,
        highest_education_country_code: bg.highestEducationCountryCode ?? null,
        diploma_recognition_status: bg.diplomaRecognitionStatus ?? null,
        work_experience_years: bg.workExperienceYears ?? null,
        target_level_code: bg.targetLevel ?? null,
        target_start_year: bg.targetStartYear ?? null,
        study_mode_preference: bg.studyModePreference ?? null,
        financing_plan: bg.financingPlan ?? null,
        sensitive_data_consent_at: bg.sensitiveDataConsentAt ?? null,
        notes: {
          lives_in_switzerland: bg.livesInSwitzerland ?? null,
          target_profession_id: bg.targetProfessionId ?? null,
          target_institution_id: bg.targetInstitutionId ?? null
        }
      });
      if (error) {
        console.warn("Failed saving route background", error.message);
        return;
      }

      // Same replace-per-save pattern as the other child tables of profiles.
      await supabase.from("profile_language_levels").delete().eq("profile_id", uid);
      if (bg.languageLevels.length > 0) {
        await supabase.from("profile_language_levels").insert(
          bg.languageLevels.map(l => ({
            profile_id: uid,
            language_code: l.languageCode,
            cefr_level: l.level,
            certificate_name: l.certificateName ?? null,
            certificate_year: l.certificateYear ?? null,
            is_self_assessed: l.isSelfAssessed
          }))
        );
      }
    } catch (e) {
      console.warn("Failed syncing route background to Supabase", e);
    }
  },

  // Auth (real Supabase Auth accounts; guest mode never calls these and stays local-only)
  //
  // PRODUCT RULE (02_Product/Backend/Prototype Limitations.md - "Login не является
  // полноценной Supabase authentication flow"): a signed-up user must get a real
  // account whose data survives clearing the browser, not a local-only profile
  // that merely LOOKS like one. `saveProfile` above already syncs to Supabase
  // once a real session exists - these methods are what create that session.
  signUp: async (
    name: string,
    email: string,
    password: string,
    language: LanguageCode
  ): Promise<{ profile: UserProfile | null; needsEmailConfirmation: boolean; error?: string }> => {
    await fetchSupabaseConfig();
    if (!isSupabaseActive()) {
      return {
        profile: null,
        needsEmailConfirmation: false,
        error: "Cloud accounts are not available right now. Try Guest mode instead."
      };
    }

    const supabase = getSupabase();
    const { data, error } = await supabase.auth.signUp({ email, password });
    if (error) return { profile: null, needsEmailConfirmation: false, error: error.message };
    if (!data.user) {
      return { profile: null, needsEmailConfirmation: false, error: "Account creation failed unexpectedly." };
    }

    // If email confirmation is required, Supabase returns a user but no
    // session - `saveProfile`'s cloud upsert needs `auth.getUser()` to
    // resolve, so the profile stays local-only until the user confirms and
    // signs in for real. It is not lost: `saveProfile` always writes locally
    // first regardless of session state.
    const needsEmailConfirmation = !data.session;

    const profile: UserProfile = {
      id: data.user.id,
      name,
      email,
      interests: [],
      goals: [],
      currentStage: "",
      language,
      onboardingComplete: false,
      createdAt: new Date().toISOString(),
      isGuest: false,
      syncState: needsEmailConfirmation ? "local" : "cloud"
    };

    await DataRepository.saveProfile(profile);

    return { profile, needsEmailConfirmation };
  },

  signIn: async (
    email: string,
    password: string
  ): Promise<{ profile: UserProfile | null; error?: string }> => {
    await fetchSupabaseConfig();
    if (!isSupabaseActive()) {
      return { profile: null, error: "Cloud accounts are not available right now. Try Guest mode instead." };
    }

    const supabase = getSupabase();
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) return { profile: null, error: error.message };

    let profile = await DataRepository.getProfile();

    // Signed in successfully but no `profiles` row exists yet (e.g. the
    // account predates this flow, or the profiles table isn't set up yet) -
    // start a fresh profile rather than failing the sign-in.
    if (!profile && data.user) {
      profile = {
        id: data.user.id,
        name: normalizeText(data.user.user_metadata?.name) ?? "",
        email: normalizeText(data.user.email) ?? email,
        interests: [],
        goals: [],
        currentStage: "",
        language: "en",
        onboardingComplete: false,
        createdAt: new Date().toISOString(),
        isGuest: false,
        syncState: "local"
      };
      await DataRepository.saveProfile(profile);
    }

    return { profile };
  },

  signOut: async (): Promise<void> => {
    if (!isSupabaseActive()) return;
    try {
      await getSupabase().auth.signOut();
    } catch (e) {
      console.warn("Failed to sign out of Supabase", e);
    }
  },

  // Trackers (cloud-first for signed-in users via tracker_goals/tracker_items,
  // local-only for guests - see 02_Product/API/Tracker API Contract.md).
  //
  // Neither table gives the client a stable identity to diff against beyond
  // the ids it generated itself, so - like the profile preference tables -
  // saveTrackers does a full replace per save rather than a partial sync.
  // Deleting a tracker_goal cascades to its tracker_items
  // (fk_tracker_items_tracker_goal ... ON DELETE CASCADE), so one delete is enough.
  getTrackers: async (): Promise<TrackerGoal[]> => {
    await fetchSupabaseConfig();
    const localTrackers = LocalMockDB.getTrackers();

    if (isSupabaseActive()) {
      try {
        const supabase = getSupabase();
        const { data: userData, error: userError } = await supabase.auth.getUser();

        if (!userError && userData?.user) {
          const uid = userData.user.id;
          const [goalsRes, itemsRes] = await Promise.all([
            supabase
              .from("tracker_goals")
              .select("*")
              .eq("profile_id", uid)
              .neq("status", "archived")
              .order("sort_order", { ascending: true }),
            supabase
              .from("tracker_items")
              .select("*")
              .eq("profile_id", uid)
              .order("sort_order", { ascending: true })
          ]);

          if (!goalsRes.error && Array.isArray(goalsRes.data)) {
            const itemsByGoal = new Map<string, TrackerChecklistItem[]>();
            for (const row of (itemsRes.data ?? []) as any[]) {
              const list = itemsByGoal.get(row.tracker_goal_id) ?? [];
              list.push({
                id: row.id,
                text: normalizeText(row.title) ?? "",
                completed: Boolean(row.is_completed),
                frequency: fromDbTrackerFrequency(row.frequency),
                stepId: normalizeId(row.metadata?.step_id) ?? undefined,
                ...itemExtrasFromDb(row)
              });
              itemsByGoal.set(row.tracker_goal_id, list);
            }

            return (goalsRes.data as any[]).map(row => {
              const items = itemsByGoal.get(row.id) ?? [];
              const tracker: TrackerGoal = {
                id: row.id,
                title: normalizeText(row.title) ?? "",
                category: fromDbTrackerCategory(row.category),
                description: normalizeText(row.description) ?? "",
                streak: asNumber(row.streak_count) ?? 0,
                progress: calculateTrackerProgress(items),
                items,
                createdAt: normalizeText(row.created_at) ?? new Date().toISOString(),
                updatedAt: normalizeText(row.updated_at),
                dueDate: normalizeText(row.due_on),
                kind: row.metadata?.kind === "applications" || row.metadata?.kind === "path" ? row.metadata.kind : undefined
              };
              return tracker;
            });
          }
        }
      } catch (e) {
        console.warn("Failed fetching trackers from Supabase", e);
      }
    }

    return localTrackers;
  },

  saveTrackers: async (trackers: TrackerGoal[]): Promise<void> => {
    await fetchSupabaseConfig();

    // Always keep a local copy for instant load and offline continuity.
    LocalMockDB.saveTrackers(trackers);

    if (isSupabaseActive()) {
      try {
        const supabase = getSupabase();
        const { data: userData, error: userError } = await supabase.auth.getUser();
        if (userError || !userData?.user) return; // guest or no session: local-only

        const uid = userData.user.id;

        const allIdsValid = trackers.every(
          goal => isValidUuid(goal.id) && goal.items.every(item => isValidUuid(item.id))
        );
        if (!allIdsValid) {
          console.warn(
            "Skipping cloud sync for trackers with non-UUID ids (pre-fix local data) - saved locally only."
          );
          return;
        }

        await supabase.from("tracker_goals").delete().eq("profile_id", uid);
        if (trackers.length === 0) return;

        const goalRows = trackers.map((goal, index) => ({
          id: goal.id,
          profile_id: uid,
          title: goal.title,
          description: goal.description || null,
          category: toDbTrackerCategory(goal.category),
          status: "active",
          streak_count: goal.streak,
          sort_order: index,
          due_on: goal.dueDate || null,
          metadata: goal.kind ? { kind: goal.kind } : {}
        }));
        const { error: goalsError } = await supabase.from("tracker_goals").insert(goalRows);
        if (goalsError) throw goalsError;

        const itemRows = trackers.flatMap(goal =>
          goal.items.map((item, index) => ({
            id: item.id,
            tracker_goal_id: goal.id,
            profile_id: uid,
            title: item.text,
            frequency: item.frequency,
            is_completed: item.completed,
            sort_order: index,
            ...itemExtrasToDb(item)
          }))
        );
        if (itemRows.length > 0) {
          const { error: itemsError } = await supabase.from("tracker_items").insert(itemRows);
          if (itemsError) throw itemsError;
        }
      } catch (e) {
        console.warn("Failed syncing trackers to Supabase", e);
      }
    }
  },

  hasStoredTrackers: () => LocalMockDB.hasTrackers(),

  // Resources (cloud-first if active, otherwise curated static set)
  getResources: (): Promise<ResourceItem[]> => loadShared("resources", async () => {
    await fetchSupabaseConfig();
    if (isSupabaseActive()) {
      try {
        const supabase = getSupabase();
        const [{ data, error }, categoryCodes] = await Promise.all([
          fetchAllRows(() => supabase.from("resources").select(RESOURCE_COLUMNS).order("id", { ascending: true })),
          fetchCodeLookup("resource_categories")
        ]);
        if (!error && Array.isArray(data) && data.length > 0) {
          const parsed = parseRows(withLookupCategory(data, "resource_category_id", categoryCodes), parseDbResource);
          if (parsed.length > 0) {
            const merged = [...parsed, ...withOrigin(OFF_RESOURCES, "static")];
            const seen = new Set<string>();
            return merged.filter(item => {
              if (seen.has(item.id)) return false;
              seen.add(item.id);
              return true;
            });
          }
        }
      } catch (err) {
        console.warn(
          "Failed to load resources from Supabase table 'resources'. Falling back to curated static data.",
          err
        );
      }
    }
    return withOrigin(OFF_RESOURCES, "static");
  }),

  subscribeToResources: async (callback: () => void) => {
    await fetchSupabaseConfig();
    if (isSupabaseActive()) {
      try {
        return getSupabase()
          .channel(`realtime-resources-sync-${crypto.randomUUID()}`)
          .on("postgres_changes", { event: "*", schema: "public", table: "resources" }, () => { shared.delete("resources"); callback(); })
          .subscribe();
      } catch (err) {
        console.warn("Failed to establish Realtime listener for resources:", err);
      }
    }
    return null;
  },

  // Institutions (canonical table first, legacy `schools` as a labelled import fallback)
  getInstitutions: (): Promise<Institution[]> => loadShared("institutions", async () => {
    await fetchSupabaseConfig();
    if (isSupabaseActive()) {
      try {
        const supabase = getSupabase();
        const canonical = await fetchAllRows(() => supabase.from("institutions").select(INSTITUTION_COLUMNS).order("id", { ascending: true }));
        const fromCanonical = parseRows(canonical.data, parseDbInstitution);
        if (fromCanonical.length > 0) return fromCanonical;

        // Legacy/import layer. Kept only until the canonical migration is complete
        // (03_Data/SQL/Data Model.md - canonical naming rule).
        const legacy = await supabase.from("schools").select("*");
        const fromLegacy = parseRows(legacy.data, parseDbInstitution);
        if (fromLegacy.length > 0) return fromLegacy;
      } catch (err) {
        console.warn(
          "Failed to load institutions from Supabase. Falling back to curated static data.",
          err
        );
      }
    }
    return withOrigin(SWISS_INSTITUTIONS, "static");
  }),

  /** Just the school type of every institution, for counting. */
  getInstitutionSubgroups: (): Promise<(string | undefined)[]> => loadShared("institution-subgroups", async () => {
    await fetchSupabaseConfig();
    if (!isSupabaseActive()) return SWISS_INSTITUTIONS.map(i => i.subgroup);
    const { data, error } = await fetchAllRows(() => getSupabase().from("institutions").select("id,institution_subgroup").order("id", { ascending: true }), 1000);
    return error ? [] : data.map(r => normalizeText(r.institution_subgroup));
  }),

  /** Focus-area codes per institution id (e.g. berufsmaturitaet, bm_wd, fachmittelschule) with their source note. */
  getInstitutionFocusAreas: async (): Promise<Map<string, { code: string; note?: string }[]>> => {
    const out = new Map<string, { code: string; note?: string }[]>();
    await fetchSupabaseConfig();
    if (!isSupabaseActive()) return out;
    try {
      const supabase = getSupabase();
      const { data } = await fetchAllRows(() =>
        supabase.from("institution_focus_areas").select("institution_id, focus_area_code, note").order("id", { ascending: true })
      );
      for (const row of data ?? []) {
        if (!row?.institution_id || !row?.focus_area_code) continue;
        const list = out.get(String(row.institution_id)) ?? [];
        list.push({ code: String(row.focus_area_code), note: row.note ?? undefined });
        out.set(String(row.institution_id), list);
      }
    } catch (err) {
      console.warn("Failed to load institution focus areas", err);
    }
    return out;
  },

  subscribeToInstitutions: async (callback: () => void) => {
    await fetchSupabaseConfig();
    if (isSupabaseActive()) {
      try {
        const channel = getSupabase().channel(`realtime-institutions-changes-${crypto.randomUUID()}`);
        channel
          .on("postgres_changes", { event: "*", schema: "public", table: "institutions" }, () => { shared.delete("institutions"); callback(); })
          .on("postgres_changes", { event: "*", schema: "public", table: "schools" }, () => { shared.delete("institutions"); callback(); });
        return channel.subscribe();
      } catch (err) {
        console.warn("Failed to establish Realtime listener for institutions/schools:", err);
      }
    }
    return null;
  },

  // Professions
  getProfessions: (): Promise<Profession[]> => loadShared("professions", async () => {
    await fetchSupabaseConfig();
    if (isSupabaseActive()) {
      try {
        const supabase = getSupabase();
        const [{ data, error }, categoryCodes] = await Promise.all([
          fetchAllRows(() => supabase.from("professions").select(PROFESSION_COLUMNS).eq("is_active", true).order("id", { ascending: true })),
          fetchCodeLookup("profession_categories")
        ]);
        if (!error && Array.isArray(data) && data.length > 0) {
          const parsed = parseRows(withLookupCategory(data, "profession_category_id", categoryCodes), parseDbProfession);
          if (parsed.length > 0) return parsed;
        }
      } catch (err) {
        console.warn("Failed to load professions from Supabase", err);
      }
    }
    return [];
  }),

  /** Titles, level and field of every profession: enough to match, search and pick. */
  getProfessionsLite: (): Promise<Profession[]> => loadShared("professions-lite", async () => {
    await fetchSupabaseConfig();
    if (!isSupabaseActive()) return [];
    try {
      const [{ data, error }, categoryCodes] = await Promise.all([
        fetchAllRows(() => getSupabase().from("professions").select(PROFESSION_LITE_COLUMNS).eq("is_active", true).order("id", { ascending: true }), 1000),
        fetchCodeLookup("profession_categories")
      ]);
      return error ? [] : parseRows(withLookupCategory(data, "profession_category_id", categoryCodes), parseDbProfession);
    } catch (err) {
      console.warn("Failed to load the short profession list", err);
      return [];
    }
  }),

  /** Curated profession -> institution pathways (see `profession_institutions`).
   *  Two queries + a client-side join, same pattern as getLearningPaths -
   *  avoids depending on PostgREST FK-embed syntax being set up just right. */
  getProfessionInstitutionLinks: async (): Promise<ProfessionInstitutionLink[]> => {
    await fetchSupabaseConfig();
    if (!isSupabaseActive()) return [];

    try {
      const supabase = getSupabase();
      const [linksRes, instRes, profRes] = await Promise.all([
        fetchAllRows(() => supabase.from("profession_institutions").select("*").eq("is_active", true)),
        supabase.from("institutions").select("id, title_en, title_de, title_fr, title_it, name, city"),
        // 1700+ professions: an unranged select would silently stop at 1000 rows.
        fetchAllRows(() => supabase.from("professions").select("id, title_en, title_de, title_fr, title_it").order("id", { ascending: true }))
      ]);

      if (linksRes.error || !Array.isArray(linksRes.data)) return [];

      const institutionsById = new Map<string, { title: string; city?: string }>();
      for (const row of (instRes.data ?? []) as any[]) {
        // Falls back to `name` since not every institution has title_* set yet -
        // without this, institutions missing title_* silently drop out of this
        // map and their profession links vanish from the UI with no error.
        const title = pickPlainText(row, "title", "name");
        if (!title) continue;
        institutionsById.set(row.id, { title, city: normalizeText(row.city) });
      }

      const professionsById = new Map<string, string>();
      for (const row of (profRes.data ?? []) as any[]) {
        const title = pickPlainText(row, "title");
        if (!title) continue;
        professionsById.set(row.id, title);
      }

      const links: ProfessionInstitutionLink[] = [];
      for (const row of linksRes.data as any[]) {
        const institution = institutionsById.get(row.institution_id);
        if (!institution) continue;
        links.push({
          id: row.id,
          professionId: row.profession_id,
          professionTitle: professionsById.get(row.profession_id),
          institutionId: row.institution_id,
          institutionTitle: institution.title,
          institutionCity: institution.city,
          note: normalizeText(row.notes_de)
        });
      }
      return links;
    } catch (err) {
      console.warn("Failed to load profession-institution links from Supabase", err);
      return [];
    }
  },

  /** Official cantonal pages (stipends, gymnasium admission, Lehrstellen, ...) for one canton, grouped by topic. */
  getCantonalLinks: async (canton: string): Promise<Map<string, CantonalLink[]>> => {
    const out = new Map<string, CantonalLink[]>();
    await fetchSupabaseConfig();
    if (!isSupabaseActive() || !/^[A-Za-z]{2}$/.test(canton)) return out;
    try {
      const { data, error } = await getSupabase()
        .from("resources")
        .select("title_de, title_en, title_fr, title_it, official_url, topic_code")
        .eq("canton_code", canton.toUpperCase())
        .eq("is_active", true)
        .not("topic_code", "is", null);
      if (error || !Array.isArray(data)) return out;
      for (const row of data as any[]) {
        const url = normalizeUrl(row.official_url);
        const title = pickLocalizedText(row, "title");
        if (!url || !title || !row.topic_code) continue;
        const list = out.get(row.topic_code) ?? [];
        list.push({ topic: row.topic_code, title, url });
        out.set(row.topic_code, list);
      }
    } catch (err) {
      console.warn("Failed to load cantonal links", err);
    }
    return out;
  },

  /** Institutions linked to one profession (profession_institutions), for the route card. */
  getProfessionInstitutionIds: async (professionId: string): Promise<string[]> => {
    await fetchSupabaseConfig();
    if (!isSupabaseActive() || !professionId) return [];
    try {
      const { data, error } = await getSupabase()
        .from("profession_institutions")
        .select("institution_id")
        .eq("profession_id", professionId)
        .eq("is_active", true);
      if (error || !Array.isArray(data)) return [];
      return data.map((row: any) => String(row.institution_id));
    } catch (err) {
      console.warn("Failed to load institutions for profession", err);
      return [];
    }
  },

  subscribeToProfessions: async (callback: () => void) => {
    await fetchSupabaseConfig();
    if (isSupabaseActive()) {
      try {
        return getSupabase()
          .channel(`realtime-professions-sync-${crypto.randomUUID()}`)
          .on("postgres_changes", { event: "*", schema: "public", table: "professions" }, callback)
          .subscribe();
      } catch (err) {
        console.warn("Failed to establish Realtime listener for professions:", err);
      }
    }
    return null;
  },

  // Learning paths: concrete, ordered routes toward a specific outcome
  // (02_Product/Requirements/... "path and next steps" is core, not support,
  // per 01_Strategy/Features.md - Уровень A). No static fallback: an empty
  // result here honestly means "no path defined yet for this goal", not
  // "the feature is broken".
  /**
   * The template paths (school, level and language routes) plus the paths of the given professions.
   * There is one path per profession (2000+, 12 700 steps): loading them all to show one took half a minute.
   */
  getLearningPaths: async (professionIds: (string | undefined)[] = []): Promise<LearningPath[]> => {
    const ids = [...new Set(professionIds.filter((id): id is string => !!id))].sort();
    const [templates, own] = await Promise.all([
      loadShared("path-templates", () => loadPaths(q => q.is("target_profession_id", null))),
      ids.length > 0 ? loadShared(`paths:${ids.join(",")}`, () => loadPaths(q => q.in("target_profession_id", ids))) : Promise.resolve([])
    ]);
    return [...templates, ...own];
  },

  /** Called while the visitor answers the questions, so the route is ready when they finish. */
  preloadRouteData: (): void => {
    DataRepository.getProfessionsLite().catch(() => undefined);
    DataRepository.getLearningPaths().catch(() => undefined);
  },

  /** Pilot directory of firms that train apprentices, with the professions each one names. */
  getTrainingCompanies: async (): Promise<TrainingCompany[]> => {
    await fetchSupabaseConfig();
    if (!isSupabaseActive()) return [];
    try {
      const supabase = getSupabase();
      const [firms, links] = await Promise.all([
        fetchAllRows(() => supabase.from("training_companies").select("*").order("id", { ascending: true })),
        fetchAllRows(() => supabase.from("training_company_professions").select("company_id, profession_id").order("id", { ascending: true }))
      ]);
      if (firms.error || !Array.isArray(firms.data)) return [];
      const byFirm = new Map<string, string[]>();
      for (const l of Array.isArray(links.data) ? links.data : []) {
        const list = byFirm.get(l.company_id) ?? [];
        list.push(l.profession_id);
        byFirm.set(l.company_id, list);
      }
      return firms.data.map(f => ({
        id: String(f.id),
        name: String(f.name),
        street: normalizeText(f.street_address),
        postalCode: normalizeText(f.postal_code),
        city: normalizeText(f.city),
        canton: normalizeText(f.canton),
        website: normalizeUrl(f.website_url),
        trainingUrl: normalizeUrl(f.training_url),
        sectorCodes: Array.isArray(f.sector_codes) ? f.sector_codes : [],
        languages: Array.isArray(f.languages) ? f.languages : [],
        schnupperlehre: typeof f.schnupperlehre === "boolean" ? f.schnupperlehre : undefined,
        professionIds: byFirm.get(f.id) ?? []
      }));
    } catch (err) {
      console.warn("Failed to load training companies", err);
      return [];
    }
  },

  /** Practical facts (school level, tests, Berufsmatura, follow-ups) for professions that have them. */
  getProfessionFacts: async (): Promise<ProfessionFacts[]> => {
    await fetchSupabaseConfig();
    if (!isSupabaseActive()) return [];
    try {
      const { data, error } = await getSupabase().from("profession_facts").select("*");
      if (error || !Array.isArray(data)) return [];
      return data.map(f => ({
        professionId: String(f.profession_id),
        durationYears: asNumber(f.duration_years),
        schoolLevel: normalizeText(f.school_level_de),
        aptitudeTests: Array.isArray(f.aptitude_tests) ? f.aptitude_tests : [],
        bmPossible: normalizeText(f.bm_possible),
        bmDirections: Array.isArray(f.bm_directions) ? f.bm_directions : [],
        fhFollowups: Array.isArray(f.fh_followups) ? f.fh_followups : [],
        weiterbildung: Array.isArray(f.weiterbildung) ? f.weiterbildung : [],
        typicalWorkplaces: normalizeText(f.typical_workplaces_de),
        sourceUrl: normalizeUrl(f.source_url)
      }));
    } catch (err) {
      console.warn("Failed to load profession facts", err);
      return [];
    }
  },

  /** Admission rules per canton and route (Gymnasium, FMS, BM, HMS). Empty list when the table is unreachable. */
  getAdmissionConditions: async (): Promise<AdmissionCondition[]> => {
    const rows = await loadActiveRows("admission_conditions");
    return rows.flatMap((r): AdmissionCondition[] => {
      const canton = normalizeText(r.canton_code);
      const route = normalizeText(r.route);
      if (!canton || !route) return [];
      return [{
        id: String(r.id),
        code: String(r.code ?? r.id),
        canton: canton.toUpperCase(),
        route,
        institutionId: normalizeId(r.institution_id) ?? undefined,
        headline: normalizeText(r.headline_de),
        requirements: normalizeText(r.requirements_de),
        examInfo: normalizeText(r.exam_info_de),
        deadline: normalizeText(r.deadline_text_de),
        timing: normalizeText(r.typical_timing_de),
        costNote: normalizeText(r.cost_note_de),
        url: normalizeUrl(r.official_url) ?? normalizeUrl(r.evidence_url),
        verified: r.verification_status === "verified",
        uk: {
          headline: normalizeText(r.headline_uk),
          requirements: normalizeText(r.requirements_uk),
          examInfo: normalizeText(r.exam_info_uk),
          deadline: normalizeText(r.deadline_text_uk),
          timing: normalizeText(r.typical_timing_uk),
          costNote: normalizeText(r.cost_note_uk)
        }
      }];
    });
  },

  /** Bridge and preparation programmes per canton. */
  getEducationPrograms: async (): Promise<EducationProgram[]> => {
    const rows = await loadActiveRows("education_programs");
    return rows.flatMap((r): EducationProgram[] => {
      const canton = normalizeText(r.canton_code);
      const title = normalizeText(r.title_de);
      if (!canton || !title) return [];
      return [{
        id: String(r.id),
        kind: normalizeText(r.kind) ?? "other",
        canton: canton.toUpperCase(),
        title,
        description: normalizeText(r.description_de),
        provider: normalizeText(r.provider_name),
        targetGroup: normalizeText(r.target_group_de),
        duration: normalizeText(r.duration_text_de),
        admission: normalizeText(r.admission_de),
        url: normalizeUrl(r.official_url) ?? normalizeUrl(r.evidence_url),
        verified: r.verification_status === "verified",
        uk: {
          title: normalizeText(r.title_uk),
          description: normalizeText(r.description_uk),
          targetGroup: normalizeText(r.target_group_uk),
          duration: normalizeText(r.duration_text_uk),
          admission: normalizeText(r.admission_uk)
        }
      }];
    });
  },

  /** Anonymous answer under the finished route (page_feedback is insert-only for the public). Returns whether it was stored. */
  sendRouteFeedback: async (f: { lang: LanguageCode; helpful: boolean; missing?: string; source?: string }): Promise<boolean> => {
    if (!isSupabaseActive()) return false;
    try {
      const { error } = await getSupabase().from("page_feedback").insert({
        page: "app/route",
        lang: f.lang,
        helpful: f.helpful,
        missing: f.missing?.trim().slice(0, 600) || null,
        context: f.source ? `source:${f.source}` : null
      });
      return !error;
    } catch {
      return false;
    }
  },

  /** Ways between stages of the system (e.g. EFZ to Fachhochschule via Berufsmatura). */
  getEducationTransitions: async (): Promise<EducationTransition[]> => {
    const rows = await loadActiveRows("education_transitions");
    return rows.flatMap((r): EducationTransition[] => {
      const from = normalizeText(r.from_node);
      const to = normalizeText(r.to_node);
      const label = normalizeText(r.label_de);
      if (!from || !to || !label) return [];
      const transitionText = (lang: "en" | "fr" | "it" | "uk") => ({
        label: normalizeText(r[`label_${lang}`]),
        conditions: normalizeText(r[`conditions_${lang}`]),
        duration: normalizeText(r[`duration_text_${lang}`]),
        typicalAge: normalizeText(r[`typical_age_text_${lang}`]),
        notes: normalizeText(r[`notes_${lang}`])
      });
      return [{
        id: String(r.id),
        from,
        to,
        kind: normalizeText(r.kind) ?? "direct",
        label,
        conditions: normalizeText(r.conditions_de),
        duration: normalizeText(r.duration_text_de),
        typicalAge: normalizeText(r.typical_age_text_de),
        notes: normalizeText(r.notes_de),
        url: normalizeUrl(r.official_url) ?? normalizeUrl(r.evidence_url),
        verified: r.verification_status === "verified",
        exception: r.route_role === "exception",
        cantons: Array.isArray(r.cantons) && r.cantons.length ? r.cantons.map((c: unknown) => String(c).toUpperCase()) : undefined,
        uk: transitionText("uk"),
        en: transitionText("en"),
        fr: transitionText("fr"),
        it: transitionText("it")
      }];
    });
  },

  /** The stages of the Swiss education system with their plain-language cards (Swiss Path Map). */
  getEducationNodes: async (): Promise<EducationNode[]> => {
    const rows = await loadActiveRows("education_nodes");
    const pick = (r: Record<string, unknown>, base: string, lang: "de" | "en" | "fr" | "it" | "uk"): string => {
      const own = normalizeText(r[`${base}_${lang}`]);
      // Ukrainian (and any language without its own text) falls back to English first, then German.
      return own ?? normalizeText(r[`${base}_en`]) ?? normalizeText(r[`${base}_de`]) ?? "";
    };
    return rows.flatMap((r): EducationNode[] => {
      const code = normalizeText(r.code);
      if (!code || !normalizeText(r.label_de)) return [];
      const langs = ["de", "en", "fr", "it", "uk"] as const;
      const label = Object.fromEntries(langs.map(l => [l, pick(r, "label", l)])) as EducationNode["label"];
      const summary = Object.fromEntries(langs.map(l => [l, pick(r, "summary", l)])) as EducationNode["summary"];
      const facts = Array.isArray(r.good_to_know_de) ? (r.good_to_know_de as unknown[]).map(f => normalizeText(f)).filter((f): f is string => !!f) : [];
      const nodeText = (lang: "en" | "fr" | "it" | "uk") => {
        const list = r[`good_to_know_${lang}`];
        const translated = Array.isArray(list) ? (list as unknown[]).map(f => normalizeText(f)).filter((f): f is string => !!f) : [];
        return {
          duration: normalizeText(r[`duration_${lang}`]),
          typicalAge: normalizeText(r[`typical_age_${lang}`]),
          diploma: normalizeText(r[`diploma_${lang}`]),
          requirements: normalizeText(r[`requirements_${lang}`]),
          cantonalNote: normalizeText(r[`cantonal_note_${lang}`]),
          // A translated list is used only when it covers every German fact.
          goodToKnow: translated.length && translated.length === facts.length ? translated : undefined
        };
      };
      return [{
        code,
        band: typeof r.band === "number" ? r.band : Number(r.band ?? 2),
        kind: normalizeText(r.kind) ?? "school",
        sortOrder: typeof r.sort_order === "number" ? r.sort_order : 99,
        label,
        summary,
        duration: normalizeText(r.duration_de),
        typicalAge: normalizeText(r.typical_age_de),
        diploma: normalizeText(r.diploma_de),
        requirements: normalizeText(r.requirements_de),
        cantonalNote: normalizeText(r.cantonal_note_de),
        goodToKnow: facts,
        url: normalizeUrl(r.official_url) ?? normalizeUrl(r.evidence_url),
        verified: r.verification_status === "verified",
        uk: nodeText("uk"),
        en: nodeText("en"),
        fr: nodeText("fr"),
        it: nodeText("it")
      }];
    });
  },

  /** Education facts for one audience (e.g. people from Ukraine with status S). German first, English where written. */
  getAudienceFacts: async (audience: string): Promise<AudienceFact[]> => {
    const rows = (await loadActiveRows("audience_facts")).filter(r => r.audience === audience);
    return rows
      .flatMap((r): AudienceFact[] => {
        const topic = normalizeText(r.topic);
        const headlineDe = normalizeText(r.headline_de);
        if (!topic || !headlineDe) return [];
        return [{
          audience,
          canton: normalizeText(r.canton_code)?.toUpperCase(),
          topic,
          node: normalizeText(r.node_code),
          sortOrder: typeof r.sort_order === "number" ? r.sort_order : 50,
          headline: { de: headlineDe, en: normalizeText(r.headline_en) ?? headlineDe, uk: normalizeText(r.headline_uk) ?? normalizeText(r.headline_en) ?? headlineDe },
          text: { de: normalizeText(r.text_de) ?? "", en: normalizeText(r.text_en) ?? normalizeText(r.text_de) ?? "", uk: normalizeText(r.text_uk) ?? normalizeText(r.text_en) ?? normalizeText(r.text_de) ?? "" },
          url: normalizeUrl(r.official_url) ?? normalizeUrl(r.evidence_url),
          verified: r.verification_status === "verified"
        }];
      })
      .sort((a, b) => a.sortOrder - b.sortOrder);
  },

  /** What each canton does at each stage of the system (Swiss Path Map, canton view). */
  getCantonStageFacts: async (): Promise<CantonStageFact[]> => {
    const rows = await loadActiveRows("canton_stage_facts");
    return rows.flatMap((r): CantonStageFact[] => {
      const canton = normalizeText(r.canton_code);
      const node = normalizeText(r.node_code);
      const headline = normalizeText(r.headline_de);
      if (!canton || !node || !headline) return [];
      return [{
        canton: canton.toUpperCase(),
        node,
        available: normalizeText(r.available) ?? "unknown",
        headline,
        text: normalizeText(r.text_de),
        url: normalizeUrl(r.official_url) ?? normalizeUrl(r.evidence_url),
        verified: r.verification_status === "verified",
        uk: { headline: normalizeText(r.headline_uk), text: normalizeText(r.text_uk) }
      }];
    });
  },

  /** Controlled vocabulary of requirements / interests with translations, cached after the first call. */
  getProfessionTraits: async (): Promise<Map<number, ProfessionTrait>> => {
    if (professionTraitsCache) return professionTraitsCache;
    await fetchSupabaseConfig();
    if (!isSupabaseActive()) return new Map();
    try {
      const { data, error } = await getSupabase().from("profession_traits").select("*");
      if (error || !Array.isArray(data)) return new Map();
      professionTraitsCache = new Map(
        data.map((r): [number, ProfessionTrait] => [
          Number(r.id),
          { id: Number(r.id), kind: r.kind === "interest" ? "interest" : "requirement", text: { de: String(r.text_de), en: normalizeText(r.text_en) ?? String(r.text_de), fr: normalizeText(r.text_fr) ?? String(r.text_de), it: normalizeText(r.text_it) ?? String(r.text_de), uk: normalizeText(r.text_uk) ?? normalizeText(r.text_en) ?? String(r.text_de) } }
        ])
      );
      return professionTraitsCache;
    } catch {
      return new Map();
    }
  },

  /** Requirements, interests, duration and similar professions of one profession (berufsberatung.ch facts). */
  getProfessionDetails: async (professionId: string): Promise<ProfessionDetails | null> => {
    await fetchSupabaseConfig();
    if (!isSupabaseActive()) return null;
    try {
      const { data, error } = await getSupabase().from("profession_details").select("*").eq("profession_id", professionId).maybeSingle();
      if (error || !data) return null;
      const ints = (v: unknown): number[] => (Array.isArray(v) ? v.map(Number).filter(Number.isFinite) : []);
      return {
        durationMinMonths: asNumber(data.duration_min_months),
        durationMaxMonths: asNumber(data.duration_max_months),
        durationNote: normalizeText(data.duration_note_de),
        requirementIds: ints(data.requirement_ids),
        interestIds: ints(data.interest_ids),
        similarCodes: Array.isArray(data.similar_codes) ? data.similar_codes.map(String) : [],
        sourceUrl: normalizeUrl(data.source_url)
      };
    } catch {
      return null;
    }
  },

  /** BFS wage statistics by occupation group (Switzerland-wide, 2024), cached after the first call. */
  getSalaryBenchmarks: async (): Promise<SalaryBenchmark[]> => {
    if (salaryBenchmarksCache) return salaryBenchmarksCache;
    await fetchSupabaseConfig();
    if (!isSupabaseActive()) return [];
    try {
      const { data, error } = await getSupabase()
        .from("salary_benchmarks")
        .select("isco_group, group_name_de, age_group, year, p10, p25, median, p75, p90, source_name, source_url")
        .eq("region", "Schweiz");
      if (error || !Array.isArray(data)) return [];
      salaryBenchmarksCache = data.flatMap((r): SalaryBenchmark[] => {
        const median = asNumber(r.median);
        if (median === undefined) return [];
        return [{
          group: String(r.isco_group),
          groupName: String(r.group_name_de ?? ""),
          age: r.age_group as SalaryBenchmark["age"],
          year: Number(r.year),
          p10: asNumber(r.p10),
          p25: asNumber(r.p25),
          median,
          p75: asNumber(r.p75),
          p90: asNumber(r.p90),
          sourceName: String(r.source_name ?? "BFS"),
          sourceUrl: normalizeUrl(r.source_url)
        }];
      });
      return salaryBenchmarksCache;
    } catch {
      return [];
    }
  },

  /** Recommended apprentice pay per apprenticeship year (professional associations, via berufsberatung.ch). */
  getApprenticeWages: async (professionId: string): Promise<ApprenticeWage[]> => {
    await fetchSupabaseConfig();
    if (!isSupabaseActive()) return [];
    try {
      const { data, error } = await getSupabase()
        .from("apprentice_wage_recommendations")
        .select("year_no, min_chf, max_chf, source_url")
        .eq("profession_id", professionId)
        .order("year_no", { ascending: true });
      if (error || !Array.isArray(data)) return [];
      return data.flatMap((r): ApprenticeWage[] => {
        const min = asNumber(r.min_chf);
        const max = asNumber(r.max_chf) ?? min;
        return min === undefined || max === undefined ? [] : [{ year: Number(r.year_no), min, max, sourceUrl: normalizeUrl(r.source_url) }];
      });
    } catch {
      return [];
    }
  },

  /** How-to resources for the given topic codes (national ones plus the canton's own). */
  getTopicResources: async (topics: string[], canton?: string): Promise<TopicResource[]> => {
    await fetchSupabaseConfig();
    if (!isSupabaseActive() || topics.length === 0) return [];
    try {
      const { data, error } = await getSupabase()
        .from("resources")
        .select("*")
        .in("topic_code", topics)
        .eq("is_active", true)
        .or(canton ? `canton_code.is.null,canton_code.eq.${canton.toUpperCase()}` : "canton_code.is.null");
      if (error || !Array.isArray(data)) return [];
      return data
        .map((r): TopicResource | null => {
          const title = pickLocalizedText(r, "title", "name");
          const url = normalizeUrl(r.official_url);
          return title && url
            ? { topic: String(r.topic_code), title, url, language: normalizeText(r.language_code), official: r.is_official === true, provider: normalizeText(r.provider_name) }
            : null;
        })
        .filter((r): r is TopicResource => r !== null);
    } catch (err) {
      console.warn("Failed to load topic resources", err);
      return [];
    }
  },

  /**
   * Real, RLS-filtered row counts for the homepage stat strip - never a
   * guessed or rounded figure. Uses `head: true` count queries (no row data
   * transferred) rather than fetching full catalogues just to measure them.
   * Returns null when Supabase isn't reachable, so the caller can hide the
   * strip entirely instead of showing zeros that look like an empty product.
   */
  getPlatformStats: async (): Promise<{ institutions: number; professions: number; learningPaths: number } | null> => {
    await fetchSupabaseConfig();
    if (!isSupabaseActive()) return null;

    try {
      const supabase = getSupabase();
      const [instRes, profRes, pathRes] = await Promise.all([
        supabase.from("institutions").select("*", { count: "exact", head: true }),
        supabase.from("professions").select("*", { count: "exact", head: true }).eq("is_active", true),
        supabase.from("learning_paths").select("*", { count: "exact", head: true }).eq("is_active", true)
      ]);

      if (instRes.error && profRes.error && pathRes.error) return null;

      return {
        institutions: instRes.count ?? 0,
        professions: profRes.count ?? 0,
        learningPaths: pathRes.count ?? 0
      };
    } catch (err) {
      console.warn("Failed to load platform stats from Supabase", err);
      return null;
    }
  },

  clearAll: () => {
    LocalMockDB.clearAll();
  }
};

/**
 * Short-lived in-memory cache for the two heaviest reads. Every school card used to
 * re-download the whole institutions table plus ~2700 profession links and 1700 profession
 * titles each time a pin was clicked; the map and the school lists fetched the institutions
 * again on every mount. Same call, same answer for a minute or two. An empty or failed
 * result is never kept, and a realtime change to the institutions table clears the cache.
 */
const cacheClearers: Array<() => void> = [];
function cacheMethod(name: "getInstitutions" | "getProfessionInstitutionLinks", ttlMs: number): void {
  const original = (DataRepository[name] as () => Promise<unknown[]>).bind(DataRepository);
  let entry: { promise: Promise<unknown[]>; at: number } | undefined;
  cacheClearers.push(() => {
    entry = undefined;
  });
  (DataRepository as Record<string, unknown>)[name] = () => {
    const now = Date.now();
    if (entry && now - entry.at < ttlMs) return entry.promise;
    const promise = original()
      .then(result => {
        if (!Array.isArray(result) || result.length === 0) entry = undefined;
        return result;
      })
      .catch(err => {
        entry = undefined;
        throw err;
      });
    entry = { promise, at: now };
    return promise;
  };
}
cacheMethod("getInstitutions", 60_000);
cacheMethod("getProfessionInstitutionLinks", 300_000);

const originalSubscribeToInstitutions = DataRepository.subscribeToInstitutions.bind(DataRepository);
DataRepository.subscribeToInstitutions = (callback: () => void) =>
  originalSubscribeToInstitutions(() => {
    cacheClearers.forEach(clear => clear());
    callback();
  });
