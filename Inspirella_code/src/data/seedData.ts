import { TrackerGoal } from "../types";

/**
 * A single example goal offered only on a user's very first visit, so the tracker
 * is not an empty box with no idea of what it is for.
 *
 * PRODUCT RULE (02_Product/Requirements/Tracker Requirements.md):
 * The tracker is downstream of a meaningful path. This example is therefore marked
 * with `isExample` so the UI can label it honestly, and it is never re-injected
 * after the user has deleted it (see `LocalMockDB.hasTrackers`).
 */
// Real (fixed) UUIDs rather than human-readable slugs: `TrackerGoal.id`/
// `TrackerChecklistItem.id` now must be valid UUIDs to match the `tracker_goals`/
// `tracker_items` Supabase columns (uuid type) once a signed-in user's trackers
// sync to the cloud - see DataRepository.saveTrackers in data/Repository.ts.
export const EXAMPLE_TRACKERS: TrackerGoal[] = [
  {
    id: "8f14e45f-ceea-467e-add2-000000000001",
    title: "Discover 3 careers",
    category: "education",
    description: "A small step each week: compare careers before you try one out",
    streak: 0,
    progress: 0,
    items: [
      {
        id: "8f14e45f-ceea-467e-add2-000000000002",
        text: "Open and compare 3 career profiles on Inspirella",
        completed: false,
        frequency: "weekly"
      },
      {
        id: "8f14e45f-ceea-467e-add2-000000000003",
        text: "Plan a trial apprenticeship or an information event",
        completed: false,
        frequency: "weekly"
      }
    ],
    createdAt: new Date().toISOString(),
    isExample: true
  }
];

// The example used to be "Learn everyday Swiss German", which was wrong for French-, Italian- and German-speaking
// visitors. Exploring careers fits every language region and leads into the product.
const EXAMPLE_TEXT: Record<string, { title: string; description: string; items: [string, string] }> = {
  de: { title: "3 Berufe entdecken", description: "Ein kleiner Schritt pro Woche: Berufe vergleichen, bevor du schnupperst", items: ["3 Berufsprofile auf Inspirella öffnen und vergleichen", "Eine Schnupperlehre oder einen Info-Anlass planen"] },
  en: { title: "Discover 3 careers", description: "A small step each week: compare careers before you try one out", items: ["Open and compare 3 career profiles on Inspirella", "Plan a trial apprenticeship or an information event"] },
  fr: { title: "Découvrir 3 métiers", description: "Un petit pas par semaine : comparer des métiers avant d'en tester un", items: ["Ouvrir et comparer 3 fiches métier sur Inspirella", "Prévoir un stage en entreprise ou une séance d'information"] },
  it: { title: "Scoprire 3 professioni", description: "Un piccolo passo alla settimana: confrontare le professioni prima di provarne una", items: ["Aprire e confrontare 3 schede professione su Inspirella", "Pianificare uno stage di orientamento o una serata informativa"] },
  uk: { title: "Відкрити 3 професії", description: "Маленький крок щотижня: порівняти професії, перш ніж спробувати одну", items: ["Відкрити й порівняти 3 профілі професій на Inspirella", "Запланувати пробну практику (Schnupperlehre) або інформаційний захід"] }
};

/** The example goal, written in the visitor's language. */
export function exampleTrackers(language: string): TrackerGoal[] {
  const t = EXAMPLE_TEXT[language] ?? EXAMPLE_TEXT.en;
  return EXAMPLE_TRACKERS.map(g => ({
    ...g,
    title: t.title,
    description: t.description,
    items: g.items.map((it, i) => ({ ...it, text: t.items[i] ?? it.text })),
    createdAt: new Date().toISOString()
  }));
}
