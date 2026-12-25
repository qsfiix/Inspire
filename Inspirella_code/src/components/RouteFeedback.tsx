import { useState } from "react";
import { X } from "lucide-react";
import type { LanguageCode } from "../types";
import { track } from "../lib/analytics";
import { DataRepository } from "../data/Repository";

const DONE_KEY = "inspirella-route-feedback";

const SOURCES = ["tiktok", "instagram", "youtube", "facebook", "search", "school", "friends", "other"] as const;
type Source = (typeof SOURCES)[number];

interface Copy {
  q: string; yes: string; no: string; missing: string; ph: string; from: string;
  labels: Partial<Record<Source, string>>; send: string; close: string; anon: string; ok: string; err: string;
}

const COPY: Record<LanguageCode, Copy> = {
  de: {
    q: "Hat dir dein Weg weitergeholfen?", yes: "Ja", no: "Nicht wirklich", missing: "Was fehlt dir noch? (freiwillig)", ph: "Zum Beispiel: Wie finde ich eine Schnupperlehre?",
    from: "Woher kennst du Inspirella? (freiwillig)", labels: { search: "Google-Suche", school: "Schule", friends: "Freunde oder Familie", other: "Anderes" },
    send: "Senden", close: "Schliessen", anon: "Anonym. Bitte schreib keine persönlichen Daten.", ok: "Danke! Das hilft uns sehr.", err: "Senden hat nicht geklappt. Bitte versuch es nochmals."
  },
  en: {
    q: "Did your route help you?", yes: "Yes", no: "Not really", missing: "What is still missing? (optional)", ph: "For example: How do I find a trial apprenticeship?",
    from: "How did you hear about Inspirella? (optional)", labels: { search: "Google search", school: "School", friends: "Friends or family", other: "Something else" },
    send: "Send", close: "Close", anon: "Anonymous. Please do not write personal data.", ok: "Thank you! This helps us a lot.", err: "Sending failed. Please try again."
  },
  fr: {
    q: "Ton parcours t'a-t-il aidé ?", yes: "Oui", no: "Pas vraiment", missing: "Que te manque-t-il encore ? (facultatif)", ph: "Par exemple : comment trouver un stage d'orientation ?",
    from: "Comment as-tu connu Inspirella ? (facultatif)", labels: { search: "Recherche Google", school: "École", friends: "Amis ou famille", other: "Autre" },
    send: "Envoyer", close: "Fermer", anon: "Anonyme. N'écris pas de données personnelles.", ok: "Merci ! Cela nous aide beaucoup.", err: "L'envoi n'a pas fonctionné. Réessaie."
  },
  it: {
    q: "Il tuo percorso ti è stato utile?", yes: "Sì", no: "Non proprio", missing: "Che cosa ti manca ancora? (facoltativo)", ph: "Per esempio: come trovo uno stage d'orientamento?",
    from: "Come hai conosciuto Inspirella? (facoltativo)", labels: { search: "Ricerca Google", school: "Scuola", friends: "Amici o famiglia", other: "Altro" },
    send: "Invia", close: "Chiudi", anon: "Anonimo. Non scrivere dati personali.", ok: "Grazie! Ci aiuta molto.", err: "Invio non riuscito. Riprova."
  },
  uk: {
    q: "Чи допоміг вам ваш шлях?", yes: "Так", no: "Не дуже", missing: "Чого ще бракує? (за бажанням)", ph: "Наприклад: як знайти пробну практику?",
    from: "Звідки ви знаєте про Inspirella? (за бажанням)", labels: { search: "Пошук Google", school: "Школа", friends: "Друзі або родина", other: "Інше" },
    send: "Надіслати", close: "Закрити", anon: "Анонімно. Будь ласка, не пишіть особистих даних.", ok: "Дякуємо! Це нам дуже допомагає.", err: "Не вдалося надіслати. Спробуйте ще раз."
  }
};

const NETWORKS: Partial<Record<Source, string>> = { tiktok: "TikTok", instagram: "Instagram", youtube: "YouTube", facebook: "Facebook" };

function alreadyDone(): boolean {
  try { return window.localStorage.getItem(DONE_KEY) === "1"; } catch { return false; }
}

/** Under the finished route: was it useful, what is missing, where do you know us from. Anonymous, sent only on "Send". */
export default function RouteFeedback({ language }: { language: LanguageCode }) {
  const c = COPY[language] ?? COPY.en;
  const [hidden, setHidden] = useState(alreadyDone);
  const [helpful, setHelpful] = useState<boolean | null>(null);
  const [missing, setMissing] = useState("");
  const [source, setSource] = useState<Source | null>(null);
  const [state, setState] = useState<"idle" | "sending" | "ok" | "error">("idle");
  if (hidden) return null;

  const remember = () => { try { window.localStorage.setItem(DONE_KEY, "1"); } catch { /* private mode */ } };
  const chip = (on: boolean) =>
    `min-h-11 rounded-xl border px-4 text-sm font-semibold cursor-pointer transition-colors ${on ? "border-plum bg-mist text-plum" : "border-line bg-card text-ink hover:border-plum"}`;

  const send = async () => {
    if (helpful === null || state === "sending") return;
    setState("sending");
    const ok = await DataRepository.sendRouteFeedback({ lang: language, helpful, missing, source: source ?? undefined });
    setState(ok ? "ok" : "error");
    if (ok) {
      remember();
      track("feedback_sent", { helpful: helpful ? "yes" : "no", source: source ?? "none", lang: language });
    }
  };

  if (state === "ok") {
    return <section className="card-premium p-6 text-left"><p role="status" className="text-sm font-semibold text-ink">{c.ok}</p></section>;
  }

  return (
    <section className="card-premium p-6 text-left space-y-4" aria-labelledby="route-feedback-title">
      <div className="flex items-start justify-between gap-3">
        <h2 id="route-feedback-title" className="text-lg font-bold text-ink">{c.q}</h2>
        <button type="button" aria-label={c.close} onClick={() => { remember(); setHidden(true); }} className="-m-2 p-3 text-muted hover:text-ink cursor-pointer">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" aria-pressed={helpful === true} className={chip(helpful === true)} onClick={() => setHelpful(true)}>{c.yes}</button>
        <button type="button" aria-pressed={helpful === false} className={chip(helpful === false)} onClick={() => setHelpful(false)}>{c.no}</button>
      </div>
      {helpful !== null && (
        <>
          <label className="block space-y-2">
            <span className="block text-sm font-semibold text-ink">{c.missing}</span>
            <textarea rows={2} maxLength={600} value={missing} onChange={e => setMissing(e.target.value)} placeholder={c.ph}
              className="w-full rounded-xl border border-line bg-card p-3 text-base text-ink placeholder-muted" />
          </label>
          <fieldset className="space-y-2">
            <legend className="text-sm font-semibold text-ink">{c.from}</legend>
            <div className="flex flex-wrap gap-2">
              {SOURCES.map(s => (
                <button key={s} type="button" aria-pressed={source === s} className={chip(source === s)} onClick={() => setSource(source === s ? null : s)}>
                  {NETWORKS[s] ?? c.labels[s]}
                </button>
              ))}
            </div>
          </fieldset>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" onClick={send} disabled={state === "sending"} className="btn-primary min-h-11 px-6 text-sm font-bold cursor-pointer disabled:opacity-60">{c.send}</button>
            <p role="status" className="text-xs text-muted">{state === "error" ? c.err : c.anon}</p>
          </div>
        </>
      )}
    </section>
  );
}
