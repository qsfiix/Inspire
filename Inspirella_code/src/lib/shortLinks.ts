/**
 * Short addresses for social profiles and videos: inspirella.ch/tt opens the six questions straight away and
 * carries the source label, so Umami shows which channel a visitor came from. Labels match the "UTM" sheet.
 */
export const START_PATH = "/onboarding/";

export const SHORT_LINKS: Record<string, string | null> = {
  start: null,
  tt: "tiktok",
  ig: "instagram",
  yt: "youtube",
  fb: "fb-page"
};

/** The address a short link leads to, or null when the path is not one. Own parameters (?lang=fr, utm_campaign=v45) are kept. */
export function shortLinkTarget(path: string, search = ""): string | null {
  const key = path.replace(/^\/+|\/+$/g, "").toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(SHORT_LINKS, key)) return null;
  const params = new URLSearchParams(search);
  const source = SHORT_LINKS[key];
  if (source) {
    params.set("utm_source", source);
    if (!params.has("utm_medium")) params.set("utm_medium", "profile");
    if (!params.has("utm_campaign")) params.set("utm_campaign", "bio");
  }
  const query = params.toString();
  return START_PATH + (query ? "?" + query : "");
}
