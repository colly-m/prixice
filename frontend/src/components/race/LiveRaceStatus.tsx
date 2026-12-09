import { useMemo } from "react";
import type { TireStint, PitStop, ConstructorStrategy, DriverInfo } from "../types/strategy";
import type { RaceTelemetryData, DriverLapTime, TrackStatusRecord } from "../../services/api";
import type { LiveDriverLap } from "../../stores/strategyStore";

export interface LiveRaceStatusProps {
  telemetry: RaceTelemetryData;
  stints: Record<string, TireStint[]>;
  pitStops: PitStop[];
  driversInfo: DriverInfo[];
  streamProgress: number;
  totalLaps: number;
  liveTelemetry?: Record<string, LiveDriverLap[]>;
}

interface ActiveDriverStatus {
  driver: string;
  code: string;
  teamColor: string;
  position: number;
  compound: string;
  compoundColor: string;
  tyreLife: number;
  inPits: boolean;
  lapTime: number;
  gapToLeader: string;
}

function formatLapTime(ms: number): string {
  if (!ms || ms <= 0) return "--";
  const secs = ms / 1000;
  const mins = Math.floor(secs / 60);
  const s = secs - mins * 60;
  return `${mins}:${s.toFixed(3).padStart(6, "0")}`;
}

function getTrackStatusAtLap(
  trackStatuses: { status: string; time: number; end_time: number | null }[],
  lap: number,
  totalLaps: number
): { status: string; label: string; color: string } {
  if (!trackStatuses.length || lap === 0) {
    return { status: "1", label: "Green Flag", color: "#00ff88" };
  }

  // Estimate lap time per lap (~85s average for F1)
  const avgLapTime = 85;
  const lapTime = lap * avgLapTime;

  for (const ts of trackStatuses) {
    const end = ts.end_time ?? Infinity;
    if (ts.time <= lapTime && lapTime < end) {
      let label = `Status ${ts.status}`;
      let color = "#888";
      switch (ts.status) {
        case "1": label = "Green Flag"; color = "#00ff88"; break;
        case "2": label = "Yellow Flag"; color = "#FDD900"; break;
        case "3": label = "Red Flag"; color = "#ff1801"; break;
        case "4": label = "Safety Car"; color = "#ff9e00"; break;
        case "5": label = "VSC"; color = "#00B5FF"; break;
        case "6": label = "Start"; color = "#00ff88"; break;
        case "7": label = "VSC Ending"; color = "#00ff88"; break;
        case "8": label = "SC Ending"; color = "#ff9e00"; break;
      }
      return { status: ts.status, label, color };
    }
  }

  return { status: "1", label: "Green Flag", color: "#00ff88" };
}

export default function LiveRaceStatus({
  telemetry,
  stints,
  pitStops,
  driversInfo,
  streamProgress,
  totalLaps,
  liveTelemetry,
}: LiveRaceStatusProps) {
  const activeDrivers = useMemo((): ActiveDriverStatus[] => {
    if (!telemetry || !streamProgress) return [];

    const driverLapTimes = telemetry.driver_lap_times;
    const currentLap = streamProgress;
    const useLive = liveTelemetry && Object.keys(liveTelemetry).length > 0;

    const statuses: ActiveDriverStatus[] = [];

    // Collect all drivers — from live telemetry first, then batch telemetry
    const allDrivers = new Set<string>();
    Object.keys(driverLapTimes).forEach((d) => allDrivers.add(d));
    if (useLive) {
      Object.keys(liveTelemetry!).forEach((d) => allDrivers.add(d));
    }

    for (const driver of allDrivers) {
      const driverStints = stints[driver] || [];
      const activeStint = driverStints.find(
        (s) => s.startLap <= currentLap && s.endLap >= currentLap
      );

      if (useLive) {
        // Use the latest live lap data for this driver
        const liveLaps = liveTelemetry![driver];
        if (liveLaps && liveLaps.length > 0) {
          const latestLive = liveLaps[liveLaps.length - 1];
          if (latestLive.lap <= currentLap || liveLaps.length === 1) {
            const info = driversInfo.find((d) => d.code === driver);
            statuses.push({
              driver,
              code: driver,
              teamColor: info?.teamColor || "#888",
              position: latestLive.position || 0,
              compound: latestLive.tyre || activeStint?.compound || "UNKNOWN",
              compoundColor: activeStint?.compoundColor || "#666666",
              tyreLife: latestLive.tyre_life || 0,
              inPits: latestLive.pit_in != null && latestLive.pit_out != null,
              lapTime: latestLive.time_ms,
              gapToLeader: "--",
            });
            continue;
          }
        }
      }

      // Fallback to batch telemetry
      const sortedLaps = (driverLapTimes[driver] || []).sort((a: DriverLapTime, b: DriverLapTime) => a.lap - b.lap);
      const validLaps = sortedLaps.filter((l: DriverLapTime) => l.valid && l.time_ms > 0);

      if (validLaps.length === 0) continue;

      const latestLap = validLaps.findLast((l: DriverLapTime) => l.lap <= currentLap) || validLaps[validLaps.length - 1];
      if (!latestLap) continue;

      const info = driversInfo.find((d) => d.code === driver);

      // Check if driver is currently in a pit stop
      const isPitting = latestLap.pit_in != null && latestLap.pit_out != null;

      // Get current position
      let position = latestLap.position || 0;

      // Calculate gap to leader (simplified: difference in cumulative time)
      const leaderLap = validLaps[0]; // approximate
      const gap = latestLap.time_ms > 0 ? `+${((latestLap.time_ms - (leaderLap?.time_ms || 0)) / 1000).toFixed(2)}s` : "--";

      statuses.push({
        driver,
        code: driver,
        teamColor: info?.teamColor || "#888",
        position,
        compound: activeStint?.compound || latestLap.tyre || "UNKNOWN",
        compoundColor: activeStint?.compoundColor || "#666666",
        tyreLife: activeStint?.endTyreLife || latestLap.tyre_life || 0,
        inPits: isPitting,
        lapTime: latestLap.time_ms,
        gapToLeader: gap,
      });
    }

    return statuses.sort((a, b) => a.position - b.position);
  }, [telemetry, stints, streamProgress, driversInfo, pitStops, liveTelemetry]);

  const raceState = useMemo(() => {
    if (!streamProgress || !telemetry) {
      return { status: "1" as string, label: "Prerace", color: "#888" };
    }
    return getTrackStatusAtLap(
      telemetry.track_statuses.map((ts: TrackStatusRecord) => ({
        status: ts.status,
        time: ts.time,
        end_time: ts.end_time,
      })),
      streamProgress,
      totalLaps
    );
  }, [streamProgress, telemetry, totalLaps]);

  const completedPitStops = useMemo(() => {
    if (!streamProgress) return 0;
    return pitStops.filter((ps) => ps.pitOutLap !== null && ps.pitOutLap <= streamProgress).length;
  }, [pitStops, streamProgress]);

  const totalPitStops = pitStops.length;

  const raceProgress = totalLaps > 0 ? Math.min(100, (streamProgress / totalLaps) * 100) : 0;

  return (
    <div className="live-race-status">
      <div className="race-clock">
        <div className="race-progress-bar">
          <div
            className="race-progress-fill"
            style={{ width: `${raceProgress}%`, backgroundColor: raceState.color }}
          />
        </div>
        <div className="race-progress-text">
          <span>
            Lap <strong>{streamProgress || 0}</strong> / {totalLaps}
          </span>
          <span className="race-state" style={{ color: raceState.color }}>
            {raceState.label}
          </span>
        </div>
      </div>

      <div className="race-stats">
        <div className="race-stat">
          <span className="stat-label">Pit Stops</span>
          <span className="stat-value">
            {completedPitStops} / {totalPitStops}
          </span>
        </div>
        <div className="race-stat">
          <span className="stat-label">Drivers Racing</span>
          <span className="stat-value">{activeDrivers.length}</span>
        </div>
      </div>

      {activeDrivers.length > 0 && (
        <div className="driver-status-grid">
          {activeDrivers.slice(0, 6).map((d) => (
            <div key={d.driver} className="driver-status-row">
              <span className="driver-rank">#{d.position}</span>
              <span className="driver-code" style={{ color: d.teamColor }}>
                {d.code}
              </span>
              <span
                className="driver-compound"
                style={{ color: d.compoundColor }}
                title={`${d.compound} (tyre life: ${d.tyreLife})`}
              >
                {d.compound}
              </span>
              <span className="driver-tyre-life">L{d.tyreLife}</span>
              <span className="driver-lap-time">{formatLapTime(d.lapTime)}</span>
              <span className="driver-gap">{d.gapToLeader}</span>
            </div>
          ))}
          {activeDrivers.length > 6 && (
            <div className="more-drivers">+{activeDrivers.length - 6} more</div>
          )}
        </div>
      )}
    </div>
  );
}
