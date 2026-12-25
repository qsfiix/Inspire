import React, { useState, useEffect, useRef, Suspense, lazy } from "react";
import { motion, AnimatePresence, MotionConfig } from "motion/react";
import {
  Sparkles,
  ArrowRight,
  Compass,
  Trophy,
  CheckCircle,
  HelpCircle,
  ShieldCheck,
  Languages,
  BookOpen,
  MapPin,
  Activity,
  User,
  ExternalLink,
  GraduationCap,
  Briefcase,
  Search,
  Filter,
  Milestone
} from "lucide-react";

import { LanguageCode, UserProfile, TrackerGoal, ResourceItem, RouteBackground } from "./types";
import { TRANSLATIONS, OFF_RESOURCES } from "./data";
import MapboxMapGate from "./components/MapboxMapGate";
import SectionGlow from "./components/SectionGlow";
import { fetchSupabaseConfig, getMapboxConfig } from "./supabaseClient";
import { DataRepository } from "./data/Repository";
import { exampleTrackers, EXAMPLE_TRACKERS } from "./data/seedData";
import { localizedMatches } from "./lib/localized";

import SiteNav from "./components/SiteNav";
import SiteFooter from "./components/SiteFooter";
import AlpenHome from "./features/home/AlpenHome";
import AlpenBackdrop from "./components/AlpenBackdrop";
import { type ThemeName, readStoredTheme, storeTheme, applyThemeToDocument } from "./lib/theme";
import { AboutView, ContactView, PrivacyView, ImpressumView } from "./features/marketing";
import { track } from "./lib/analytics";

const SwissPathMap = lazy(() => import("./components/SwissPathMap"));
// The signed-in screens are only needed after the visitor leaves the home page, so they load on demand.
const LoginView = lazy(() => import("./features/auth").then(m => ({ default: m.LoginView })));
const OnboardingView = lazy(() => import("./features/auth").then(m => ({ default: m.OnboardingView })));
const DashboardView = lazy(() => import("./features/dashboard").then(m => ({ default: m.DashboardView })));
const ProfileView = lazy(() => import("./features/dashboard").then(m => ({ default: m.ProfileView })));
const ResourcesCareersView = lazy(() => import("./features/resourcesCareers").then(m => ({ default: m.ResourcesCareersView })));
const TrackerSystem = lazy(() => import("./components/TrackerSystem"));

import { PUBLIC_TABS, PROTECTED_TABS, OPEN_TO_GUESTS, STATIC_TAB_PATHS, pathForTab, tabFromLocation } from "./lib/routes";

export default function App() {
  // Language of a visitor without a saved profile: the address (?lang=uk, used for shared links), then the language
  // chosen on an earlier visit, then the browser's language, otherwise English.
  const [currentLanguage, setCurrentLanguage] = useState<LanguageCode>(() => {
    const known = ["de", "en", "fr", "it", "uk"];
    try {
      const fromUrl = new URLSearchParams(window.location.search).get("lang")?.toLowerCase();
      if (fromUrl && known.includes(fromUrl)) {
        window.localStorage.setItem("inspirella-lang", fromUrl);
        return fromUrl as LanguageCode;
      }
      const saved = window.localStorage.getItem("inspirella-lang");
      if (saved && known.includes(saved)) return saved as LanguageCode;
    } catch { /* blocked storage: fall through */ }
    // First visit: the browser's own language (a visitor from Lausanne or Lugano lands in French or Italian),
    // English only when none of the five site languages is among the browser's preferences.
    try {
      const prefs = (navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language]) || [];
      for (const p of prefs) {
        const base = String(p || "").toLowerCase().split("-")[0];
        if (known.includes(base)) return base as LanguageCode;
      }
    } catch { /* no navigator: fall through */ }
    return "en";
  });
  // Every page has its own address (/pathmap/, /ressourcen/ ...) so search engines can follow links to it and the
  // browser's back/forward buttons walk through the pages instead of leaving the site.
  const [activeTab, setActiveTab] = useState<string>(() => {
    const fromLocation = tabFromLocation();
    // the six questions have their own address (short links from the social profiles lead there)
    if (fromLocation === "onboarding") return fromLocation;
    return fromLocation && PUBLIC_TABS.includes(fromLocation) ? fromLocation : "home";
  });
  const isLoggedInRef = useRef(false);
  // A guest who opened a members' page (a shared link to /ressourcen/ or /pathmap/) lands there after sign-up or guest start.
  const pendingTab = useRef<string | null>(null);
  // a shared map link (/pathmap/?from=language&to=efz) keeps its route through the sign-up or guest start
  useState(() => {
    try {
      const q = new URLSearchParams(window.location.search);
      if (window.location.pathname.startsWith("/pathmap") && (q.get("from") || q.get("to"))) {
        window.sessionStorage.setItem("inspirella_pathmap_route", JSON.stringify({ from: q.get("from") ?? "", to: q.get("to") ?? "" }));
      }
    } catch { /* ignore */ }
    return null;
  });
  const takePendingTab = (fallback: string) => {
    const tab = pendingTab.current;
    pendingTab.current = null;
    return tab ?? fallback;
  };
  const replaceNextHistory = useRef(true);
  // false until the stored profile has been read: a private address (/tracker/) must survive that short wait.
  const bootstrapped = useRef(false);
  const initialHashTab = useRef(tabFromLocation());
  // Links between the Swiss Path Map and the rest of the platform (cleared when the target page is left).
  const [pathMapFocus, setPathMapFocus] = useState<string | null>(null);
  // "/ressourcen/?beruf=<code>" (the link on every profession page) opens that profession.
  const [careersFocus, setCareersFocus] = useState<{ section: "professions" | "institutions"; node: string; profession?: string } | null>(() => {
    if (typeof window === "undefined") return null;
    const code = new URLSearchParams(window.location.search).get("beruf");
    return code ? { section: "professions", node: "", profession: code } : null;
  });
  const [isLoggedIn, setIsLoggedIn] = useState<boolean>(false);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [trackers, setTrackers] = useState<TrackerGoal[]>([]);
  // "alpen" (default) or "nacht" (the earlier dark theme). Components still take "dark" | "light".
  const [themeName, setThemeName] = useState<ThemeName>(() => readStoredTheme());
  const isDark = themeName === "nacht";
  const theme: "dark" | "light" = isDark ? "dark" : "light";
  // Both themes share the Alpenglühen layout; "nacht" is its night colouring.
  const isAlpenHome = activeTab === "home";
  const [mapboxConfig, setMapboxConfig] = useState<{ accessToken?: string; styleUrl?: string }>({});
  const [authError, setAuthError] = useState<string | null>(null);
  const [pendingConfirmationEmail, setPendingConfirmationEmail] = useState<string | null>(null);
  useEffect(() => {
    // the plain-text home written into the HTML (see index.html) has done its job once the app is on screen
    requestAnimationFrame(() => document.getElementById("prerender")?.remove());
  }, []);

  const handleThemeToggle = () => {
    const next: ThemeName = isDark ? "alpen" : "nacht";
    setThemeName(next);
    storeTheme(next);
  };

  // Dynamic Resources State synchronizer
  const [resourcesList, setResourcesList] = useState<ResourceItem[]>(OFF_RESOURCES);
  const [resourceSearch, setResourceSearch] = useState<string>("");
  const [resourceCategoryFilter, setResourceCategoryFilter] = useState<string>("all");

  const t = TRANSLATIONS[currentLanguage];

  // The resources table is large and only the catalogue shows it: load it when the catalogue opens.
  const [resourcesWanted, setResourcesWanted] = useState(false);
  useEffect(() => {
    if (activeTab === "resources") setResourcesWanted(true);
  }, [activeTab]);

  // Fetch and sync resources from DataRepository
  useEffect(() => {
    if (!resourcesWanted) return;
    let active = true;
    let subscription: any = null;

    const loadResources = async () => {
      const data = await DataRepository.getResources();
      if (active) {
        setResourcesList(data);
      }
    };

    const init = async () => {
      await loadResources();
      subscription = await DataRepository.subscribeToResources(() => {
        console.log("Realtime Database Sync: resources table changed. Syncing...");
        loadResources();
      });
    };

    init();

    return () => {
      active = false;
      if (subscription && typeof subscription.unsubscribe === 'function') {
        subscription.unsubscribe();
      }
    };
  }, [resourcesWanted]);

  // Theme on <html data-theme> (the first paint already set it, see index.html) and the body classes.
  useEffect(() => {
    applyThemeToDocument(themeName);
    document.body.style.backgroundColor = "";
    document.body.style.color = "";
  }, [themeName, isDark]);

  // Card spotlight (index.css .card-premium): one delegated listener feeds
  // the cursor position to whichever premium card is under the pointer.
  // Written straight to the DOM so mouse movement never re-renders React.
  // Cards marked .tilt-3d also lean towards the cursor in perspective.
  useEffect(() => {
    let tilted: HTMLElement | null = null;
    const onPointerMove = (e: PointerEvent) => {
      const target = e.target as Element | null;
      const tilt = target?.closest?.(".tilt-3d") as HTMLElement | null;
      if (tilted && tilted !== tilt) {
        tilted.style.setProperty("--rx", "0deg");
        tilted.style.setProperty("--ry", "0deg");
        tilted = null;
      }
      const card = target?.closest?.(".card-premium, .card-premium-glow") as HTMLElement | null;
      if (!card) return;
      const rect = card.getBoundingClientRect();
      card.style.setProperty("--sx", `${e.clientX - rect.left}px`);
      card.style.setProperty("--sy", `${e.clientY - rect.top}px`);
      if (tilt && e.pointerType === "mouse") {
        const r = tilt.getBoundingClientRect();
        const px = (e.clientX - r.left) / r.width - 0.5;
        const py = (e.clientY - r.top) / r.height - 0.5;
        tilt.style.setProperty("--rx", `${(-py * 10).toFixed(2)}deg`);
        tilt.style.setProperty("--ry", `${(px * 12).toFixed(2)}deg`);
        tilted = tilt;
      }
    };
    document.addEventListener("pointermove", onPointerMove, { passive: true });
    return () => document.removeEventListener("pointermove", onPointerMove);
  }, []);

  // Bootstrap app state
  useEffect(() => {

    const initData = async () => {
      // Attempt connecting and retrieving Supabase/Mapbox runtime credentials
      await fetchSupabaseConfig();
      setMapboxConfig(getMapboxConfig());

      // Recover cached states from DataRepository
      const cachedProfile = await DataRepository.getProfile();
      const cachedTrackers = await DataRepository.getTrackers();

      if (cachedProfile) {
        setUserProfile(cachedProfile);
        // a language in the address (?lang=uk on a shared link) wins over the saved profile for this visit
        if (!/[?&]lang=(de|en|fr|it|uk)\b/i.test(window.location.search)) setCurrentLanguage(cachedProfile.language);
        setIsLoggedIn(true);
        isLoggedInRef.current = true;
        // A refresh on /tracker/ stays on the tracker; otherwise land on the dashboard (or onboarding).
        const wanted = initialHashTab.current;
        const next = cachedProfile.onboardingComplete
          ? (wanted && wanted !== "home" && wanted !== "login" && wanted !== "onboarding" ? wanted : "dashboard")
          : cachedProfile.isGuest && wanted && OPEN_TO_GUESTS.includes(wanted)
            ? wanted
            : "onboarding";
        // only rewrite the current history entry when the page really changes
        if ((tabFromLocation() ?? "home") !== next) replaceNextHistory.current = true;
        setActiveTab(next);
      }
      bootstrapped.current = true;
      if (!cachedProfile) {
        const here = tabFromLocation();
        if (here && (OPEN_TO_GUESTS.includes(here) || here === "onboarding")) {
          // A shared link to the map or the catalogue opens right away: a guest session starts in the background
          // (nothing is sent anywhere), and the short questions can be answered later from the dashboard.
          const guestProfile = newGuestProfile();
          setUserProfile(guestProfile);
          await DataRepository.saveProfile(guestProfile);
          setIsLoggedIn(true);
          isLoggedInRef.current = true;
          setActiveTab(here);
        } else if (here && PROTECTED_TABS.includes(here)) {
          pendingTab.current = here;
          replaceNextHistory.current = true;
          setActiveTab("login");
        }
      }

      // An empty tracker list means the user deleted their goals and that choice
      // must be respected. Only offer the example goal when there is no sign of
      // an existing list anywhere - neither this browser's local cache nor
      // (for a signed-in user) the cloud. Checking `hasStoredTrackers()` alone
      // would miss a signed-in user's real cloud trackers on a new device (no
      // local cache yet) and immediately overwrite them with the example goal,
      // since saveTrackers() replaces the whole cloud list on every save.
      if (DataRepository.hasStoredTrackers() || cachedTrackers.length > 0) {
        // The old untouched example ("Learn everyday Swiss German") is swapped for the current one.
        const oldExample = (g: TrackerGoal) => g.isExample && g.id === EXAMPLE_TRACKERS[0].id && g.items.every(i => !i.completed)
          && /Schweizerdeutsch|Swiss German|suisse allemand|svizzero tedesco|швейцарську німецьку/i.test(g.title);
        if (cachedTrackers.some(oldExample)) {
          const fresh = exampleTrackers(currentLanguage)[0];
          const updated = cachedTrackers.map(g => (oldExample(g) ? fresh : g));
          setTrackers(updated);
          DataRepository.saveTrackers(updated);
        } else {
          setTrackers(cachedTrackers);
        }
      } else {
        const initialTrackers: TrackerGoal[] = exampleTrackers(currentLanguage);
        setTrackers(initialTrackers);
        DataRepository.saveTrackers(initialTrackers);
      }
    };
    
    initData();
  }, []);

  // Sync state helpers
  const handleUpdateTrackers = (updated: TrackerGoal[]) => {
    setTrackers(updated);
    DataRepository.saveTrackers(updated);
  };

  useEffect(() => {
    document.documentElement.lang = currentLanguage;
  }, [currentLanguage]);

  const handleLanguageChange = async (lang: LanguageCode) => {
    setCurrentLanguage(lang);
    try { window.localStorage.setItem("inspirella-lang", lang); } catch { /* ignore */ }
    if (userProfile) {
      const nextProfile = { ...userProfile, language: lang };
      setUserProfile(nextProfile);
      await DataRepository.saveProfile(nextProfile);
    }
  };

  // Generic profile field save (currently used for the "about me" bio field,
  // ProfileView.tsx) - mirrors handleLanguageChange's update-then-persist shape.
  const handleUpdateProfile = async (patch: Partial<UserProfile>) => {
    if (!userProfile) return;
    const nextProfile = { ...userProfile, ...patch };
    setUserProfile(nextProfile);
    await DataRepository.saveProfile(nextProfile);
  };

  // Auth operations - real Supabase accounts (see 02_Product/Backend/Prototype
  // Limitations.md: login must not merely look like an account while actually
  // being local-only storage indistinguishable from Guest mode).
  const handleSignUp = async (authName: string, authEmail: string, authPassword: string) => {
    if (!authEmail || !authName || !authPassword) return;
    setAuthError(null);
    setPendingConfirmationEmail(null);

    const { profile, needsEmailConfirmation, error } = await DataRepository.signUp(
      authName,
      authEmail,
      authPassword,
      currentLanguage
    );

    if (error || !profile) {
      setAuthError(error || "Something went wrong creating your account.");
      return;
    }

    if (needsEmailConfirmation) {
      setPendingConfirmationEmail(authEmail);
      return;
    }

    setUserProfile(profile);
    setIsLoggedIn(true);
    setActiveTab("onboarding");
  };

  const handleSignIn = async (authEmail: string, authPassword: string) => {
    if (!authEmail || !authPassword) return;
    setAuthError(null);
    setPendingConfirmationEmail(null);

    const { profile, error } = await DataRepository.signIn(authEmail, authPassword);

    if (error || !profile) {
      setAuthError(error || "Could not sign in with these details.");
      return;
    }

    setUserProfile(profile);
    setCurrentLanguage(profile.language);
    setIsLoggedIn(true);
    setActiveTab(profile.onboardingComplete ? takePendingTab("dashboard") : "onboarding");
  };

  const newGuestProfile = (): UserProfile => ({
    name: "Guest Explorer",
    email: "explorer@inspirella.ch",
    interests: [],
    goals: [],
    currentStage: "",
    language: currentLanguage,
    onboardingComplete: false,
    createdAt: new Date().toISOString(),
    isGuest: true,
    syncState: "local"
  });

  const handleBypassAuth = async () => {
    // "Start" pressed by someone who already has a profile must never overwrite their answers.
    if (userProfile) {
      setActiveTab(userProfile.onboardingComplete ? "dashboard" : "onboarding");
      return;
    }
    // A guest starts with an empty profile and answers the same short questions as a new
    // account: recommendations must come from their answers, never from an assumed profile
    // (a 15-year-old used to land on a "tertiary student" dashboard they had never described).
    const guestProfile = newGuestProfile();
    setUserProfile(guestProfile);
    await DataRepository.saveProfile(guestProfile);
    setIsLoggedIn(true);
    setActiveTab("onboarding");
  };

  const handleLogout = () => {
    // Reset local UI state immediately; end the Supabase session in the
    // background so logout feels instant regardless of network latency.
    DataRepository.clearAll();
    setIsLoggedIn(false);
    setUserProfile(null);
    setActiveTab("home");
    DataRepository.signOut().catch(() => {});
  };

  // Navigation redirect wrapper for secure zone checking
  // Small profile patches from child views (for example the canton picked in the route card).
  const handleProfileUpdate = async (patch: Partial<UserProfile>) => {
    if (!userProfile) return;
    const next = { ...userProfile, ...patch };
    setUserProfile(next);
    await DataRepository.saveProfile(next);
  };

  // The WebGL backdrop reads the current page from the body (see PhoenixScene).
  useEffect(() => {
    document.body.dataset.scenePage = activeTab;
  }, [activeTab]);

  useEffect(() => {
    isLoggedInRef.current = isLoggedIn;
  }, [isLoggedIn]);

  // Page -> URL: every page change adds a history entry (the first one, and the automatic jump to the
  // dashboard for a returning user, replace the current entry so back never lands on an empty page).
  useEffect(() => {
    const here = tabFromLocation();
    if (!bootstrapped.current && here && PROTECTED_TABS.includes(here) && activeTab === "home") return;
    if ((here ?? "home") === activeTab) {
      replaceNextHistory.current = false;
      // an old "#/pathmap" address is tidied up into the real path
      if (window.location.hash.startsWith("#/")) window.history.replaceState({ tab: activeTab }, "", pathForTab(activeTab));
      return;
    }
    const url = pathForTab(activeTab);
    if (replaceNextHistory.current) window.history.replaceState({ tab: activeTab }, "", url);
    else window.history.pushState({ tab: activeTab }, "", url);
    // a new page starts at its top (back/forward keep the browser's own position: they return above)
    window.scrollTo(0, 0);
    replaceNextHistory.current = false;
  }, [activeTab]);

  // URL -> page: the browser's back/forward buttons.
  useEffect(() => {
    const onPopState = () => {
      const tab = tabFromLocation() ?? "home";
      if (!isLoggedInRef.current && PROTECTED_TABS.includes(tab)) {
        pendingTab.current = tab;
        replaceNextHistory.current = true;
        setActiveTab("login");
      } else {
        setActiveTab(tab);
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useEffect(() => {
    // a focus waiting behind sign-up (a shared profession link) is kept until that page opens
    if (activeTab !== "pathmap" && pendingTab.current !== "pathmap") setPathMapFocus(null);
    if (activeTab !== "resources" && pendingTab.current !== "resources") setCareersFocus(null);
  }, [activeTab]);

  const openPathMapAt = (node?: string) => {
    setPathMapFocus(node ?? null);
    handleTabTransition("pathmap");
  };
  const openCareersFor = (section: "professions" | "institutions", node: string) => {
    setCareersFocus({ section, node });
    handleTabTransition("resources");
  };

  const handleTabTransition = (tabId: string) => {
    if (tabId in STATIC_TAB_PATHS) {
      // about / legal pages are static HTML pages
      window.location.assign(STATIC_TAB_PATHS[tabId]);
    } else if (!isLoggedIn && PROTECTED_TABS.includes(tabId)) {
      pendingTab.current = tabId;
      setActiveTab("login");
    } else if (tabId === "dashboard" && userProfile?.isGuest && !userProfile.onboardingComplete) {
      // a guest who came in through a shared link answers the short questions before the dashboard
      setActiveTab("onboarding");
    } else {
      setActiveTab(tabId);
    }
  };

  // Filter resources based on current search metrics.
  // Uses `localizedMatches` so a record that is only partially translated
  // (common for real database rows) can never crash the catalogue.
  const filteredResources = resourcesList.filter((res) => {
    const matchesSearch =
      localizedMatches(res.title, currentLanguage, resourceSearch) ||
      localizedMatches(res.description, currentLanguage, resourceSearch);
    const matchesCat = resourceCategoryFilter === "all" || res.category === resourceCategoryFilter;
    return matchesSearch && matchesCat;
  });

  // Dynamic Design Tokens for Premium Custom Styling supporting Light and Dark modes
  // We use border-violet-950/20 & bg-violet-950/5 in light mode to provide elegant dark violet accents and deep elements
  const tCard = isDark 
    ? "border border-white/10 bg-[#06040a]/40 bg-white/5 backdrop-blur-xl" 
    : "border-2 border-violet-950/30 bg-white shadow-[0_4px_25px_rgba(46,16,101,0.06)] backdrop-blur-xl hover:shadow-[0_4px_30px_rgba(46,16,101,0.1)] transition duration-300";
  
  const tCardAccent = isDark 
    ? "border border-white/5 bg-white/[0.02] backdrop-blur-sm" 
    : "border-2 border-violet-950/30 bg-violet-100/70 shadow-[inset_0_1px_5px_rgba(46,16,101,0.03)]";
  
  const tCardGlow = isDark 
    ? "bg-zinc-950/60 border border-violet-900/50 shadow-[0_0_30px_rgba(109,40,217,0.15)] shadow-violet-950/30" 
    : "border-2 border-violet-950/45 bg-white shadow-[0_8px_35px_rgba(46,16,101,0.18)] glow-ambient-violet";
  
  const tTextTitle = "text-ink font-extrabold";
  const tTextSub = "text-ink font-black";
  const tTextBody = isDark ? "text-zinc-300 font-sans" : "text-black font-bold leading-relaxed";
  const tTextMuted = "text-ink font-black";
  
  // Dark violet accent block (темно-фиолетовый акцент с сиянием)
  const tPurpleAccentBlock = isDark
    ? "bg-violet-950/25 border border-violet-800/30 text-violet-200"
    : "dark-accent-block p-6 rounded-2xl border-l-[6px] border-l-violet-950 border-y-violet-950/15 border-r-violet-950/15 text-violet-950 shadow-[0_0_20px_rgba(109,40,217,0.06)]";

  // Form inputs
  const tInput = isDark
    ? "border border-white/15 bg-white/5 text-white placeholder-zinc-500 focus:border-white/35 focus:ring-1 focus:ring-slate-800"
    : "border-2 border-violet-950/20 bg-white text-indigo-950 placeholder-violet-950/45 focus:border-violet-950 focus:ring-2 focus:ring-violet-950/10 shadow-sm";

  const tOption = "bg-card text-ink";

  return (
    // reducedMotion="user": every motion animation below honours the OS
    // "reduce motion" setting (transforms off, fades kept) automatically.
    <MotionConfig reducedMotion="user">
    <div className={`min-h-screen transition-colors duration-300 flex flex-col relative select-none ${
      "text-ink"
    }`}>
      {/* Mountain range behind the app pages (the home has its own landscape, the map none) */}
      {activeTab !== "home" && activeTab !== "map" && <AlpenBackdrop tab={activeTab} />}

      {/* Global Navigation Bar */}
      <SiteNav
        currentLanguage={currentLanguage}
        onLanguageChange={handleLanguageChange}
        activeTab={activeTab}
        onTabChange={handleTabTransition}
        isLoggedIn={isLoggedIn}
        onLogout={handleLogout}
        onStartGuest={handleBypassAuth}
        theme={themeName}
        onThemeToggle={handleThemeToggle}
      />

      {/* Alpenglühen home: full-bleed, outside the page container */}
      {isAlpenHome && <AlpenHome language={currentLanguage} onTab={handleTabTransition} onStartGuest={handleBypassAuth} />}

      {/* Main Viewport Content Card Grid */}
      {!isAlpenHome && <div className="flex-grow flex flex-col alp-pagewrap">
      <main className="flex-grow max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <AnimatePresence mode="wait">
          
          {/* VIEW: About */}
          {activeTab === "about" && (
            <AboutView t={t} isDark={isDark} tTextTitle={tTextTitle} tTextBody={tTextBody} tCard={tCard} handleTabTransition={handleTabTransition} language={currentLanguage} />
          )}

          {/* VIEW: Contact Form */}
          {activeTab === "contact" && (
            <ContactView t={t} isDark={isDark} tTextTitle={tTextTitle} tTextSub={tTextSub} tInput={tInput} tCard={tCard} />
          )}

          {/* VIEW: Privacy Notice */}
          {activeTab === "privacy" && (
            <PrivacyView language={currentLanguage} isDark={isDark} tTextTitle={tTextTitle} handleTabTransition={handleTabTransition} />
          )}

          {/* VIEW: Impressum */}
          {activeTab === "impressum" && (
            <ImpressumView language={currentLanguage} isDark={isDark} tTextTitle={tTextTitle} handleTabTransition={handleTabTransition} />
          )}

          {/* VIEW: Login Sign Up Frame */}
          {activeTab === "login" && (
            <Suspense key="view-login" fallback={null}><LoginView
              t={t}
              currentLanguage={currentLanguage}
              isDark={isDark}
              tInput={tInput}
              handleSignUp={handleSignUp}
              handleSignIn={handleSignIn}
              handleBypassAuth={handleBypassAuth}
              authError={authError}
              pendingConfirmationEmail={pendingConfirmationEmail}
              onDismissConfirmation={() => setPendingConfirmationEmail(null)}
            /></Suspense>
          )}

          {/* VIEW: Onboarding Questionnaire */}
          {activeTab === "onboarding" && userProfile && (
            <Suspense key="view-onboarding" fallback={null}><OnboardingView t={t} currentLanguage={currentLanguage} isDark={isDark} initialProfile={userProfile} submitOnboarding={async (interests: string[], goals: string[], stage: string, route?: RouteBackground) => {
              if (!userProfile) return;
              const completedProfile: UserProfile = {
                ...userProfile,
                interests,
                goals,
                currentStage: stage,
                onboardingComplete: true
              };
              setUserProfile(completedProfile);
              await DataRepository.saveProfile(completedProfile);
              if (route) {
                const answered = Object.entries(route).some(([k, v]) =>
                  k === "languageLevels" ? (v as unknown[]).length > 0 : v !== undefined
                );
                if (answered) await DataRepository.saveRouteBackground(route);
              }
              track("route_saved", { lang: String(currentLanguage) });
              setActiveTab(takePendingTab("dashboard"));
            }} /></Suspense>
          )}

          {/* VIEW: Personalized Dashboard & Home */}
          {activeTab === "dashboard" && (
            <Suspense key="view-dashboard" fallback={null}><DashboardView
              onProfileUpdate={handleProfileUpdate}
              t={t}
              isDark={isDark}
              currentLanguage={currentLanguage}
              userProfile={userProfile}
              theme={theme}
              handleTabTransition={handleTabTransition}
              trackers={trackers}
              onTrackersChange={handleUpdateTrackers}
              onOpenPathMap={openPathMapAt}
            /></Suspense>
          )}

          {/* VIEW: Interactive Mapbox WebGIS Grid */}
          {/* VIEW: Swiss Path Map: the whole education system (public, no login needed) */}
          {activeTab === "pathmap" && (
            <motion.div
              key="view-pathmap"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="relative"
            >
              <SectionGlow isDark={isDark} corner="top-left" />
              <div className="relative">
                <Suspense fallback={null}>
                  <SwissPathMap
                    currentLanguage={currentLanguage}
                    theme={theme}
                    isLoggedIn={isLoggedIn}
                    onGoalSet={() => handleTabTransition("dashboard")}
                    onStartPlanning={handleBypassAuth}
                    focusNode={pathMapFocus}
                    onOpenProfessions={node => openCareersFor("professions", node)}
                    onOpenSchools={node => openCareersFor("institutions", node)}
                  />
                </Suspense>
              </div>
            </motion.div>
          )}

          {activeTab === "map" && (
            <motion.div
              key="view-map"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="space-y-4"
            >
              <div className="relative">
                <SectionGlow isDark={isDark} corner="top-left" />
                <h1 className={`relative text-xl font-bold tracking-tight text-ink font-black`}>{t.mapHeader}</h1>
                <p className={`relative text-xs mt-0.5 text-ink font-bold`}>{t.mapSub}</p>
              </div>

              {/* Render Mapbox Component */}
              <MapboxMapGate
                currentLanguage={currentLanguage}
                theme={theme}
                accessToken={mapboxConfig.accessToken}
                styleUrl={mapboxConfig.styleUrl}
                onGoalSet={() => handleTabTransition("dashboard")}
                onShowOnPathMap={openPathMapAt}
                onOpenSchools={() => handleTabTransition("resources")}
              />
            </motion.div>
          )}

          {/* VIEW: Resources & Careers hub (web resources + professions + institutions) */}
          {activeTab === "resources" && (
            <Suspense key="view-resources" fallback={null}><ResourcesCareersView
              t={t}
              isDark={isDark}
              currentLanguage={currentLanguage}
              theme={theme}
              resourceSearch={resourceSearch}
              setResourceSearch={setResourceSearch}
              resourceCategoryFilter={resourceCategoryFilter}
              setResourceCategoryFilter={setResourceCategoryFilter}
              filteredResources={filteredResources}
              resourcesList={resourcesList}
              userProfile={userProfile}
              onGoalSet={() => handleTabTransition("dashboard")}
              focus={careersFocus}
              onShowOnPathMap={openPathMapAt}
            /></Suspense>
          )}

          {/* VIEW: Fully Interactive Habit & Goals Tracker */}
          {activeTab === "tracker" && (
            <motion.div
              key="view-tracker"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="space-y-4"
            >
              <div>
                <h1 className={`text-xl font-bold tracking-tight ${isDark ? "text-white" : "text-[var(--ink)]"}`}>{t.trackerHeader}</h1>
                <p className={`text-xs mt-0.5 ${isDark ? "text-zinc-400" : "text-[var(--muted)]"}`}>{t.trackerSub}</p>
              </div>

              {/* Render the full tracker mini-system */}
              <Suspense fallback={null}><TrackerSystem
                currentLanguage={currentLanguage}
                trackers={trackers}
                onTrackersChange={handleUpdateTrackers}
                theme={theme}
              /></Suspense>
            </motion.div>
          )}

          {/* VIEW: Profile & Account preferences */}
          {activeTab === "profile" && (
            <Suspense key="view-profile" fallback={null}><ProfileView
              t={t}
              isDark={isDark}
              userProfile={userProfile}
              currentLanguage={currentLanguage}
              handleLanguageChange={handleLanguageChange}
              handleLogout={handleLogout}
              handleUpdateProfile={handleUpdateProfile}
            /></Suspense>
          )}

        </AnimatePresence>
      </main>
      </div>}

      {/* Persistent global footer */}
      <SiteFooter language={currentLanguage} onLanguageChange={handleLanguageChange} />

    </div>
    </MotionConfig>
  );
}
