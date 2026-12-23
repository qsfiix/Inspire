// Swiss terms for pre-rendered career and school pages.
export const LANGUAGE_LABEL = { uk: "Українською", en: "In English", fr: "En français", it: "In italiano" };

const frTypes: Record<string, string> = {
  apprenticeship_efz: "Apprentissage CFC", apprenticeship_eba: "Apprentissage AFP",
  fachausweis: "Brevet fédéral", diplom: "Diplôme fédéral", hf_diploma: "École supérieure (ES)",
  fh_bachelor: "Bachelor HES", university: "Université ou EPF"
};
const itTypes: Record<string, string> = {
  apprenticeship_efz: "Tirocinio AFC", apprenticeship_eba: "Tirocinio CFP",
  fachausweis: "Attestato professionale federale", diplom: "Diploma federale",
  hf_diploma: "Scuola specializzata superiore (SSS)", fh_bachelor: "Bachelor SUP", university: "Università o politecnico federale"
};

export const careers = {
  fr: {
    careers: "Métiers", types: frTypes, regulated: "Profession réglementée",
    year: (n: number) => n === 1 ? "1 an" : n + " ans", months: (n: number) => n + " mois",
    range: (a: string, b: string) => a + " à " + b, perMonth: "par mois",
    lyear: (n: number) => n + (n === 1 ? "re" : "e") + " année",
    glance: "En bref", degree: "Titre", duration: "Durée", appWage: "Salaire en apprentissage",
    wage: (g: string) => "Salaire du groupe professionnel « " + g + " »",
    median: (v: string, a: string, b: string) => v + " par mois, salaire brut médian à plein temps. La moitié centrale des salaires se situe entre " + a + " et " + b + ".",
    approx: "environ ",
    wageNote: "Les salaires en apprentissage sont recommandés par les associations professionnelles (orientation.ch). Ils varient selon la région et l’entreprise. Les autres salaires concernent l’ensemble du groupe professionnel et proviennent de l’Enquête suisse sur la structure des salaires 2024 de l’OFS.",
    bm: "Maturité professionnelle possible", yes: "Oui", no: "Non", next: "Suites possibles (en allemand)",
    what: "En quoi consiste ce métier ?", tasks: "Activités", daily: "Au quotidien", places: "Lieux de travail",
    tools: "Outils", access: "Conditions d’accès", path: "Formation", fit: "À qui s’adresse ce métier ?",
    reqs: "Qualités requises", ints: "Centres d’intérêt", onward: "Et après ?",
    schools: "Où se former ?", related: "Métiers proches", more: (n: number) => "et " + n + " de plus",
    cta: "Explorer ce métier dans Inspirella →", deVersion: "Version allemande",
    lead: (t: string) => t + " en Suisse.", descDur: (d: string) => "Durée de la formation de " + d + ".",
    descWage: (v: string) => "Salaire en apprentissage dès " + v + ".", descMedian: (v: string) => "Salaire médian de " + v + ".",
    titleParts: (a: boolean, w: boolean, s: boolean) => [a ? "apprentissage" : "formation", ...(w ? ["salaire"] : []), ...(s ? ["écoles"] : [])],
    source: (link: string, date: string) => `Inspirella t’aide à t’orienter. Pour les informations officielles, consulte ${link} et le service d’orientation de ton canton. ${date ? "Dernière vérification le " + date + ". " : ""}<a href="/methodik/">Méthode (en allemand)</a>`,
    sourceSpecific: (u: string) => `<a href="${u}" rel="noopener">la fiche métier de référence</a>`,
    sourceGeneral: (u: string) => `<a href="${u}" rel="noopener">berufsberatung.ch</a>`,
    nav: { about: "À propos", app: "Ouvrir l’application" }, country: "Suisse"
  },
  it: {
    careers: "Professioni", types: itTypes, regulated: "Professione regolamentata",
    year: (n: number) => n === 1 ? "1 anno" : n + " anni", months: (n: number) => n === 1 ? "1 mese" : n + " mesi",
    range: (a: string, b: string) => "da " + a + " a " + b, perMonth: "al mese",
    lyear: (n: number) => n + "° anno", glance: "In breve", degree: "Titolo", duration: "Durata", appWage: "Salario durante il tirocinio",
    wage: (g: string) => "Salario del gruppo professionale «" + g + "»",
    median: (v: string, a: string, b: string) => v + " al mese, salario lordo mediano a tempo pieno. Il 50% centrale dei salari è compreso tra " + a + " e " + b + ".",
    approx: "circa ",
    wageNote: "I salari di tirocinio sono raccomandati dalle associazioni professionali (orientamento.ch) e variano secondo la regione e l’azienda. Gli altri salari riguardano l’intero gruppo professionale e provengono dalla Rilevazione svizzera della struttura dei salari 2024 dell’UST.",
    bm: "Possibilità di conseguire la maturità professionale", yes: "Sì", no: "No", next: "Percorsi successivi (in tedesco)",
    what: "In cosa consiste questa professione?", tasks: "Attività", daily: "Lavoro quotidiano", places: "Luoghi di lavoro",
    tools: "Strumenti", access: "Condizioni di accesso", path: "Formazione", fit: "A chi si rivolge?",
    reqs: "Requisiti", ints: "Interessi", onward: "E dopo?", schools: "Dove formarsi?", related: "Professioni affini",
    more: (n: number) => "e altre " + n, cta: "Esplora la professione in Inspirella →", deVersion: "Versione tedesca",
    lead: (t: string) => t + " in Svizzera.", descDur: (d: string) => "Durata " + d + ".",
    descWage: (v: string) => "Salario di tirocinio a partire da " + v + ".", descMedian: (v: string) => "Salario mediano di " + v + ".",
    titleParts: (a: boolean, w: boolean, s: boolean) => [a ? "tirocinio" : "formazione", ...(w ? ["salario"] : []), ...(s ? ["scuole"] : [])],
    source: (link: string, date: string) => `Inspirella ti aiuta a orientarti. Per le informazioni ufficiali consulta ${link} e il servizio di orientamento del tuo Cantone. ${date ? "Ultima verifica il " + date + ". " : ""}<a href="/methodik/">Metodo (in tedesco)</a>`,
    sourceSpecific: (u: string) => `<a href="${u}" rel="noopener">la scheda professionale di riferimento</a>`,
    sourceGeneral: (u: string) => `<a href="${u}" rel="noopener">berufsberatung.ch</a>`,
    nav: { about: "Chi siamo", app: "Apri l’app" }, country: "Svizzera"
  }
};

export const careerHubs = {
  fr: {
    title: "Métiers et formations en Suisse | Inspirella", h1: "Métiers en Suisse",
    lead: (n: number) => `Découvre ${n} métiers et formations en Suisse, les activités, la durée des études, les salaires et les écoles.`,
    groups: { ...frTypes, apprenticeship_efz: "Apprentissage CFC (3 à 4 ans)", apprenticeship_eba: "Apprentissage AFP (2 ans)", other: "Autres métiers" }
  },
  it: {
    title: "Professioni e formazioni in Svizzera | Inspirella", h1: "Professioni in Svizzera",
    lead: (n: number) => `Esplora ${n} professioni e formazioni in Svizzera e scopri attività, durata, salari e scuole.`,
    groups: { ...itTypes, apprenticeship_efz: "Tirocinio AFC (3 o 4 anni)", apprenticeship_eba: "Tirocinio CFP (2 anni)", other: "Altre professioni" }
  }
};

export const schools = {
  fr: {
    schools: "Écoles", school: "École",
    types: { federal_institute_of_technology: "École polytechnique fédérale", teacher_education: "Haute école pédagogique", university: "Université", university_of_applied_sciences: "Haute école spécialisée", fachmittelschule: "École de culture générale", gymnasium: "Gymnase", international_school: "École internationale", private_school: "École privée", continuing_education_center: "Centre de formation continue", vocational_school: "École professionnelle" } as Record<string, string>,
    canton: (c: string) => "Canton · " + c, overview: "Présentation", profile: "À qui s’adresse cette école ?",
    admission: "Admission", application: "Inscription", language: "Langue d’enseignement", life: "Vie étudiante",
    intl: "Étudiants internationaux", housing: "Logement", shortName: "Abréviation", kind: "Type", location: "Lieu",
    address: "Adresse", profCount: "Métiers sur Inspirella", about: "À propos de cette école", progs: "Métiers et formations",
    more: careers.fr.more, map: "Voir sur la carte →", site: "Site officiel",
    studies: (n: number) => n === 1 ? "Voir la formation sur la page en allemand." : `Voir les ${n} formations sur la page en allemand.`,
    deVersion: "Version allemande", descCount: (n: number) => n === 1 ? "Une fiche sur Inspirella." : `${n} métiers et formations sur Inspirella.`,
    titleParts: ["formations", "admission"],
    source: (site: string, date: string) => `Pour confirmer l’admission, les délais et les frais, consulte ${site} et le service d’orientation de ton canton. ${date === "voir la méthode" ? "" : "Dernière vérification le " + date + ". "}<a href="/methodik/">Méthode (en allemand)</a>`,
    siteLink: (u: string) => `<a href="${u}" rel="noopener">le site de l’école</a>`,
    siteNone: "le site de l’école", seeMethod: "voir la méthode"
  },
  it: {
    schools: "Scuole", school: "Scuola",
    types: { federal_institute_of_technology: "Politecnico federale", teacher_education: "Alta scuola pedagogica", university: "Università", university_of_applied_sciences: "Scuola universitaria professionale", fachmittelschule: "Scuola specializzata", gymnasium: "Liceo", international_school: "Scuola internazionale", private_school: "Scuola privata", continuing_education_center: "Centro di formazione continua", vocational_school: "Scuola professionale" } as Record<string, string>,
    canton: (c: string) => "Cantone · " + c, overview: "Presentazione", profile: "A chi si rivolge questa scuola?",
    admission: "Ammissione", application: "Iscrizione", language: "Lingua d’insegnamento", life: "Vita studentesca",
    intl: "Studenti internazionali", housing: "Alloggio", shortName: "Sigla", kind: "Tipo", location: "Località",
    address: "Indirizzo", profCount: "Professioni su Inspirella", about: "Informazioni sulla scuola", progs: "Professioni e formazioni",
    more: careers.it.more, map: "Vedi sulla mappa →", site: "Sito ufficiale",
    studies: (n: number) => n === 1 ? "Vedi il corso sulla pagina in tedesco." : `Vedi i ${n} corsi sulla pagina in tedesco.`,
    deVersion: "Versione tedesca", descCount: (n: number) => n === 1 ? "Una scheda su Inspirella." : `${n} professioni e formazioni su Inspirella.`,
    titleParts: ["formazioni", "ammissione"],
    source: (site: string, date: string) => `Per confermare le condizioni d’ammissione, le scadenze e le tasse, consulta ${site} e il servizio di orientamento del tuo Cantone. ${date === "vedi metodo" ? "" : "Ultima verifica il " + date + ". "}<a href="/methodik/">Metodo (in tedesco)</a>`,
    siteLink: (u: string) => `<a href="${u}" rel="noopener">il sito della scuola</a>`,
    siteNone: "il sito della scuola", seeMethod: "vedi metodo"
  }
};

export const cantons = {
  fr: { AG: "Argovie", AI: "Appenzell Rhodes-Intérieures", AR: "Appenzell Rhodes-Extérieures", BE: "Berne", BL: "Bâle-Campagne", BS: "Bâle-Ville", FR: "Fribourg", GE: "Genève", GL: "Glaris", GR: "Grisons", JU: "Jura", LU: "Lucerne", NE: "Neuchâtel", NW: "Nidwald", OW: "Obwald", SG: "Saint-Gall", SH: "Schaffhouse", SO: "Soleure", SZ: "Schwytz", TG: "Thurgovie", TI: "Tessin", UR: "Uri", VD: "Vaud", VS: "Valais", ZG: "Zoug", ZH: "Zurich" },
  it: { AG: "Argovia", AI: "Appenzello Interno", AR: "Appenzello Esterno", BE: "Berna", BL: "Basilea Campagna", BS: "Basilea Città", FR: "Friburgo", GE: "Ginevra", GL: "Glarona", GR: "Grigioni", JU: "Giura", LU: "Lucerna", NE: "Neuchâtel", NW: "Nidvaldo", OW: "Obvaldo", SG: "San Gallo", SH: "Sciaffusa", SO: "Soletta", SZ: "Svitto", TG: "Turgovia", TI: "Ticino", UR: "Uri", VD: "Vaud", VS: "Vallese", ZG: "Zugo", ZH: "Zurigo" }
};
