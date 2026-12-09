import { useMemo } from "react";
import type { TireStint, PitStop, DriverInfo } from "../types/strategy";
import type { RaceTelemetryData } from "../../services/api";

export interface TireStintTimelineProps {
  stints: Record<string, TireStint[]>;
  driversInfo: DriverInfo[];
  totalLaps: number;
  streamProgress: number;
  selectedLap: number | null;
  onSelectLap: (lap: number) => void;
}

function formatTime(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds - mins * 60;
  if (mins > 0) {
    return `${mins}:${secs.toFixed(3).padStart(6, "0")}`;
  }
  return `${secs.toFixed(3)}s`;
}

function getDriverDisplay(stints: TireStint[], driversInfo: DriverInfo[]): string {
  const driver = stints[0]?.driver;
  if (!driver) return "";
  const info = driversInfo.find((d) => d.code === driver);
  return info?.name || driver;
}

export default function TireStintTimeline({
  stints,
  driversInfo,
  totalLaps,
  streamProgress,
  selectedLap,
  onSelectLap,
}: TireStintTimelineProps) {
  const driverOrder = Object.entries(stints)
    .filter(([, s]) => s.length > 0)
    .map(([driver]) => driver)
    .sort((a, b) => {
      const posA = driversInfo.find((d) => d.code === a)?.position || 99;
      const posB = driversInfo.find((d) => d.code === b)?.position || 99;
      return posA - posB;
    });

  const legend = [
    { compound: "SOFT", color: "#FF1801" },
    { compound: "MEDIUM", color: "#FDD900" },
    { compound: "HARD", color: "#FFFFFF" },
    { compound: "INTER", color: "#00A000" },
    { compound: "WET", color: "#0066CC" },
  ];

  return (
    <div className="stint-timeline">
      <div className="stint-timeline-header">
        <h4>Tire Stints</h4>
        <div className="stint-legend">
          {legend.map((l) => (
            <span key={l.compound} className="legend-item">
              <span
                className="legend-color"
                style={{ backgroundColor: l.color }}
              />
              {l.compound}
            </span>
          ))}
        </div>
      </div>

      {driverOrder.map((driver) => {
        const driverStints = stints[driver] || [];
        if (!driverStints.length) return null;

        const info = driversInfo.find((d) => d.code === driver);
        const driverColor = info?.teamColor || "#888";

        return (
          <div key={driver} className="stint-driver-row">
            <span className="driver-code" style={{ color: driverColor }}>
              {driver}
            </span>
            <div className="stint-track">
              {driverStints.map((stint, i) => {
                const widthPct = Math.max(4, (stint.lapCount / totalLaps) * 100);
                const isPast = streamProgress > 0 ? stint.endLap <= streamProgress : true;
                const isFuture = streamProgress > 0 ? stint.startLap > streamProgress : false;
                const isActive = streamProgress > 0 && stint.startLap <= streamProgress && stint.endLap >= streamProgress;
                const isSelected = selectedLap !== null && selectedLap >= stint.startLap && selectedLap <= stint.endLap;

                let className = "stint-bar";
                if (isFuture) className += " future";
                if (isActive) className += " active";
                if (isSelected) className += " highlighted";

                return (
                  <div key={`${driver}-${i}`}>
                    <div
                      className={className}
                      style={{
                        backgroundColor: stint.compoundColor,
                        width: `${widthPct}%`,
                        minWidth: "6px",
                        height: "24px",
                        position: "relative",
                      }}
                      title={`${stint.compound} • Laps ${stint.startLap}-${stint.endLap} (${stint.lapCount})\nAvg: ${(stint.avgLapTimeMs / 1000).toFixed(3)}s\nDegradation: ${stint.degradation.toFixed(3)}s/lap`}
                      onClick={() => onSelectLap(stint.startLap)}
                    >
                      {stint.pitStopLap != null && i > 0 && (
                        <span className="pit-stop-marker-small" title={`Pit at lap ${stint.pitStopLap}`}>
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            <span className="driver-stint-info">
              {driverStints.length} stints
            </span>
          </div>
        );
      })}

      {driverOrder.length === 0 && (
        <p className="no-stint-data">No stint data available</p>
      )}
    </div>
  );
}
