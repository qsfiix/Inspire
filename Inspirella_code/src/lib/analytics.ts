/**
 * Privacy-friendly visit statistics (no cookies, no personal data), switched on only when a script is configured.
 *
 * Set at build time (Railway variables):
 *   VITE_ANALYTICS_SRC     the script URL, e.g. https://plausible.io/js/script.hash.js or https://cloud.umami.is/script.js
 *   VITE_ANALYTICS_DOMAIN  Plausible: the site domain (inspirella.ch)
 *   VITE_ANALYTICS_ID      Umami: the website id
 *
 * Without VITE_ANALYTICS_SRC nothing is loaded and no request is made. The app switches pages with a URL hash
 * (#/pathmap), so for Plausible use the "script.hash.js" variant: it counts every page change.
 */
export function loadAnalytics(): void {
  if (typeof document === "undefined") return;
  const src = import.meta.env.VITE_ANALYTICS_SRC as string | undefined;
  if (!src || !/^https:\/\//.test(src)) return;
  // Respect "Do Not Track" and never count local development.
  if (navigator.doNotTrack === "1" || /^(localhost|127\.0\.0\.1)$/.test(location.hostname)) return;

  const script = document.createElement("script");
  script.defer = true;
  script.src = src;
  const domain = import.meta.env.VITE_ANALYTICS_DOMAIN as string | undefined;
  const id = import.meta.env.VITE_ANALYTICS_ID as string | undefined;
  if (domain) script.setAttribute("data-domain", domain);
  if (id) script.setAttribute("data-website-id", id);
  document.head.appendChild(script);
}

/** The seven funnel events of the marketing plan, plus onboarding_step (which question was reached). Activation = onboarding_done + route_saved or goal_added. */
export type AnalyticsEvent =
  | "onboarding_start"
  | "onboarding_step"
  | "onboarding_done"
  | "route_saved"
  | "goal_added"
  | "profession_opened"
  | "share_clicked"
  | "feedback_sent";

/**
 * Counts one event in the cookieless statistics (Umami or Plausible), if loaded.
 * Only the fact of the event plus a coarse label (language, kind). Never names, ages,
 * onboarding answers, goal contents, free text or anything that identifies a person.
 * Without a configured script this does nothing; it never throws into the app.
 */
export function track(name: AnalyticsEvent, data?: Record<string, string>): void {
  if (typeof window === "undefined") return;
  try {
    const w = window as unknown as {
      umami?: { track: (n: string, d?: Record<string, string>) => void };
      plausible?: (n: string, o?: { props: Record<string, string> }) => void;
    };
    if (w.umami && typeof w.umami.track === "function") w.umami.track(name, data);
    else if (typeof w.plausible === "function") w.plausible(name, data ? { props: data } : undefined);
  } catch {
    // statistics must never break the app
  }
}
