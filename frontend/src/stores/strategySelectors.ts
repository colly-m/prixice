import { useMemo } from "react";
import { useStrategyStore } from "./strategyStore";
import { StrategyProcessor } from "../services/strategyProcessor";
import type { TireStint, PitStop, ConstructorStrategy } from "../components/types/strategy";

export function useStrategyData() {
  const telemetry = useStrategyStore((s) => s.telemetry);

  return useMemo(() => {
    if (!telemetry) return null;

    // Pre-compute all strategy data ONCE (no streamProgress dependency)
    // Live components filter by streamProgress or use liveTelemetry from the store
    return {
      stints: StrategyProcessor.computeStints(telemetry),
      pitStops: StrategyProcessor.computePitStops(telemetry),
      constructorAvg: StrategyProcessor.computeConstructorAverages(telemetry),
      driversInfo: StrategyProcessor.getDriversInfo(telemetry),
      trackStatusEvents: StrategyProcessor.getTrackStatusEvents(telemetry, telemetry.total_laps),
      raceControlEvents: StrategyProcessor.getRaceControlEvents(telemetry),
    };
  }, [telemetry]);
}

export function useDriverStints(driver: string) {
  const telemetry = useStrategyStore((s) => s.telemetry);

  return useMemo((): TireStint[] => {
    if (!telemetry) return [];
    const allStints = StrategyProcessor.computeStints(telemetry);
    return allStints[driver] || [];
  }, [telemetry, driver]);
}

export function useDriverPitStops(driver: string): PitStop[] {
  const telemetry = useStrategyStore((s) => s.telemetry);

  return useMemo(() => {
    if (!telemetry) return [];
    return StrategyProcessor.computePitStops(telemetry).filter(
      (ps) => ps.driver === driver
    );
  }, [telemetry, driver]);
}

export function useConstructorComparison(): ConstructorStrategy[] {
  const telemetry = useStrategyStore((s) => s.telemetry);

  return useMemo(() => {
    if (!telemetry) return [];
    return StrategyProcessor.computeConstructorAverages(telemetry);
  }, [telemetry]);
}
