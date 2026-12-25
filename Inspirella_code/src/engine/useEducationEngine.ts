import { useState, useEffect } from "react";
import { DataRepository } from "../data/Repository";
import { UserProfile, Profession, Institution, ResourceItem } from "../types";
import { EducationEngine, EngineRecommendation } from "./EducationEngine";

type EngineData = [Profession[], Institution[], ResourceItem[]];

/**
 * "route" needs only the professions (the ladder of the dashboard); "full" also ranks schools and resources.
 * The repository shares the downloads between all parts of the page.
 */
export type EngineScope = "route" | "full";

function loadEngineData(scope: EngineScope): Promise<EngineData> {
  return Promise.all([
    DataRepository.getProfessionsLite(),
    scope === "full" ? DataRepository.getInstitutions() : Promise.resolve([]),
    scope === "full" ? DataRepository.getResources() : Promise.resolve([])
  ]);
}

/** Fired by DataRepository.saveRouteBackground so every engine instance recomputes. */
export const ROUTE_CHANGED_EVENT = "inspirella:route-changed";

export function useEducationEngine(profile: UserProfile | null, scope: EngineScope = "full") {
  const [recommendation, setRecommendation] = useState<EngineRecommendation | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [routeVersion, setRouteVersion] = useState(0);

  useEffect(() => {
    const onChange = () => setRouteVersion(v => v + 1);
    window.addEventListener(ROUTE_CHANGED_EVENT, onChange);
    return () => window.removeEventListener(ROUTE_CHANGED_EVENT, onChange);
  }, []);

  useEffect(() => {
    let active = true;

    async function computeRecommendations() {
      if (!profile) {
        setRecommendation(null);
        setLoading(false);
        return;
      }

      try {
        setLoading(true);
        // Load the core datasets required for analysis
        const [[professions, institutions, resources], route] = await Promise.all([
          loadEngineData(scope),
          DataRepository.getRouteBackground()
        ]);

        if (!active) return;

        // Initialize the Education Engine
        const engine = new EducationEngine(
          profile,
          professions,
          institutions,
          resources,
          route
        );

        // Run the engine
        const engineResult = engine.run();

        setRecommendation(engineResult);
        setError(null);
      } catch (err: any) {
        console.error("Education Engine failure:", err);
        setError("The Education Engine encountered an issue computing your path.");
      } finally {
        if (active) setLoading(false);
      }
    }

    computeRecommendations();

    return () => {
      active = false;
    };
  }, [profile, routeVersion, scope]); // Re-run if profile objectives/stage or the route answers change

  return { recommendation, loading, error };
}
