import type { TireStint, PitStop } from "../types/strategy";
import type { RaceTelemetryData } from "../../services/api";
import type { LiveDriverLap } from "../../stores/strategyStore";

export interface StintSummaryProps {
  stints: Record<string, TireStint[]>;
  pitStops: PitStop[];
  telemetry: RaceTelemetryData;
  streamProgress: number;
  liveTelemetry?: Record<string, LiveDriverLap[]>;
}

function getUniqueCompounds(stints: Record<string, TireStint[]>): string[] {
  const compounds = new Set<string>();
  for (const driverStints of Object.values(stints)) {
    for (const stint of driverStints) {
      compounds.add(stint.compound);
    }
  }
  return Array.from(compounds);
}

function getActiveStint(stints: Record<string, TireStint[]>, driver: string, lap: number): TireStint | null {
  const driverStints = stints[driver] || [];
  for (const stint of driverStints) {
    if (stint.startLap <= lap && stint.endLap >= lap) {
      return stint;
    }
  }
  return null;
}

export default function StintSummary({ stints, pitStops, telemetry, streamProgress, liveTelemetry }: StintSummaryProps) {
  const totalDrivers = liveTelemetry && Object.keys(liveTelemetry).length > 0
    ? Object.keys(liveTelemetry).length
    : Object.keys(stints).length;
  const totalStints = Object.values(stints).reduce((sum, s) => sum + s.length, 0);

  const pitStopCount = liveTelemetry && Object.keys(liveTelemetry).length > 0
    ? Object.values(liveTelemetry).reduce((sum, laps) => sum + laps.filter((l) => l.pit_in != null).length, 0)
    : pitStops.length;

  const uniqueCompounds = getUniqueCompounds(stints);

  const driversAtCurrentLap = streamProgress > 0
    ? Object.keys(stints).filter((driver) => {
        const stint = getActiveStint(stints, driver, streamProgress);
        return stint != null;
      })
    : Object.keys(stints);

  if (liveTelemetry && Object.keys(liveTelemetry).length > 0) {
    const liveActiveDrivers = Object.entries(liveTelemetry).filter(([_, laps]) => {
      const last = laps[laps.length - 1];
      return last && last.lap <= streamProgress;
    }).length;
    driversAtCurrentLap.length = liveActiveDrivers;
  }

  return (
    <div className="stint-summary">
      <div className="stint-summary-card">
        <span className="label">Drivers</span>
        <span className="value">{totalDrivers}</span>
      </div>
      <div className="stint-summary-card">
        <span className="label">Stints</span>
        <span className="value">{totalStints}</span>
      </div>
      <div className="stint-summary-card">
        <span className="label">Pit Stops</span>
        <span className="value">{pitStopCount}</span>
      </div>
      <div className="stint-summary-card">
        <span className="label">Compounds</span>
        <span className="value">{uniqueCompounds.length}</span>
      </div>
      {streamProgress > 0 && (
        <div className="stint-summary-card">
          <span className="label">Active</span>
          <span className="value">{driversAtCurrentLap.length}</span>
        </div>
      )}
    </div>
  );
}
