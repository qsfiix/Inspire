import { describe, expect, it } from "vitest";
import { nextStudy, occupationalGroup } from "./career-terms";

describe("career labels for facts stored only in German", () => {
  const group = "35 Informations- und Kommunikationstechniker";
  const diploma = "eidg. Fachausweis Wirtschaftsinformatiker/in";
  const expected = {
    en: ["Information and communications technicians", "Business IT specialist — Federal certificate (Fachausweis)"],
    uk: ["Техніки з інформаційних і комунікаційних технологій", "Фахівець із бізнес-інформатики — Федеральний сертифікат (Fachausweis)"],
    fr: ["Techniciens de l’information et de la communication", "Informaticien de gestion — Brevet fédéral"],
    it: ["Tecnici dell’informazione e della comunicazione", "Informatico di gestione — Attestato professionale federale"]
  };
  for (const lang of ["en", "uk", "fr", "it"] as const) {
    it("renders the pay group and study option in " + lang, () => {
      expect(occupationalGroup(group, lang)).toBe(expected[lang][0]);
      expect(nextStudy(diploma, lang)).toBe(expected[lang][1]);
    });
  }

  it("distinguishes similar programmes with different qualifications", () => {
    expect(nextStudy("HF Wirtschaftsinformatiker/in", "it")).toBe("Informatico di gestione — Scuola specializzata superiore (SSS)");
    expect(nextStudy("eidg. Diplom Verkaufsleiter/in", "fr")).toBe("Chef de vente — Diplôme fédéral");
  });

  it("keeps unrecognised source terms readable without assigning an old translation", () => {
    expect(occupationalGroup("35 Neue Gruppe", "fr")).toBe("Neue Gruppe");
    expect(nextStudy("HF Neues Fach", "uk")).toBe("HF Neues Fach");
  });
});
