import { useState, useEffect, useMemo } from "react";
import { api, type RaceTelemetryData, type DriverInfo } from "../services/api";
import { StrategyProcessor } from "../services/strategyProcessor";

interface DriverPanelProps {
  raceId: string;
}

export function DriverPanel({ raceId }: DriverPanelProps) {
  const [telemetry, setTelemetry] = useState<RaceTelemetryData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<"drivers" | "circuit" | "markets">("drivers");

  useEffect(() => {
    if (!raceId) {
      setTelemetry(null);
      return;
    }

    let cancelled = false;
    setIsLoading(true);

    api
      .getRaceTelemetry(raceId)
      .then((data: RaceTelemetryData) => {
        if (!cancelled) {
          setTelemetry(data);
        }
      })
      .catch((err) => {
        console.error("Failed to fetch driver telemetry:", err);
        if (!cancelled) {
          setTelemetry(null);
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [raceId]);

  const driversInfo = useMemo(() => {
    if (!telemetry) return [];
    return StrategyProcessor.getDriversInfo(telemetry);
  }, [telemetry]);

  const driverLapTimes = useMemo(() => {
    if (!telemetry) return {};
    return telemetry.driver_lap_times;
  }, [telemetry]);

  const qualifyingTimes = useMemo(() => {
    if (!telemetry?.qualifying_times) return {};
    return telemetry.qualifying_times;
  }, [telemetry]);

  if (isLoading || !telemetry) {
    return (
      <div className="driver-panel">
        <div className="panel-header">
          <h3>Drivers</h3>
        </div>
        <div className="panel-loading">
          {isLoading ? "Loading driver data..." : "Select a race"}
        </div>
      </div>
    );
  }

  return (
    <div className="driver-panel">
      <div className="panel-header">
        <h3>Drivers</h3>
        <div className="panel-tabs">
          <button
            className={activeTab === "drivers" ? "active" : ""}
            onClick={() => setActiveTab("drivers")}
          >
            Drivers
          </button>
          <button
            className={activeTab === "circuit" ? "active" : ""}
            onClick={() => setActiveTab("circuit")}
          >
            Circuit
          </button>
          <button
            className={activeTab === "markets" ? "active" : ""}
            onClick={() => setActiveTab("markets")}
          >
            Markets
          </button>
        </div>
      </div>

      {activeTab === "drivers" && (
        <div className="driver-list">
          {driversInfo.map((driver) => {
            const laps = driverLapTimes[driver.code] || [];
            const lap1 = laps.find((l) => l.lap === 1);
            const quali = qualifyingTimes[driver.code];
            const latestLap = laps[laps.length - 1];
            
            return (
              <div key={driver.code} className="driver-row">
                <div className="driver-main">
                  <span className="driver-code" style={{ color: driver.teamColor }}>
                    {driver.code}
                  </span>
                  <span className="driver-name">{driver.name}</span>
                  <span className="driver-team" style={{ borderLeftColor: driver.teamColor }}>
                    {driver.team}
                  </span>
                </div>
                <div className="driver-times">
                  {lap1 && lap1.valid && (
                    <span className="lap-time" title="Lap 1">
                      {formatTime(lap1.time_ms)}
                    </span>
                  )}
                  {quali && (
                    <span className="quali-time" title="Qualifying">
                      {formatTime(quali.time_ms)}
                    </span>
                  )}
                  {latestLap && latestLap.valid && latestLap.lap !== 1 && (
                    <span className="latest-lap" title={`Lap ${latestLap.lap}`}>
                      {formatTime(latestLap.time_ms)}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {activeTab === "circuit" && (
        <div className="circuit-info">
          <div className="info-row">
            <span className="info-label">Circuit</span>
            <span className="info-value">{telemetry.circuit}</span>
          </div>
          <div className="info-row">
            <span className="info-label">Year</span>
            <span className="info-value">{telemetry.year}</span>
          </div>
          <div className="info-row">
            <span className="info-label">Round</span>
            <span className="info-value">{telemetry.round}</span>
          </div>
          <div className="info-row">
            <span className="info-label">Total Laps</span>
            <span className="info-value">{telemetry.total_laps}</span>
          </div>
          <div className="info-row">
            <span className="info-label">Drivers</span>
            <span className="info-value">{driversInfo.length}</span>
          </div>
          <div className="info-row">
            <span className="info-label">Race ID</span>
            <span className="info-value monospace">{telemetry.race_id}</span>
          </div>
        </div>
      )}

      {activeTab === "markets" && (
        <div className="markets-summary">
          <div className="market-stat">
            <span className="stat-value">4</span>
            <span className="stat-label">Scenarios</span>
          </div>
          <div className="market-stat">
            <span className="stat-value">{driversInfo.length}</span>
            <span className="stat-label">Drivers</span>
          </div>
          <div className="market-stat">
            <span className="stat-value">{driversInfo.length * 4}</span>
            <span className="stat-label">Total Markets</span>
          </div>
          <div className="market-stat">
            <span className="stat-value">LMSR</span>
            <span className="stat-label">AMM Type</span>
          </div>
          <p className="market-desc">
            Each driver has 4 first-lap markets:
          </p>
          <ul className="market-scenarios">
            <li>vs Qualifying</li>
            <li>vs Formation</li>
            <li>vs Field Avg</li>
            <li>vs Rival</li>
          </ul>
        </div>
      )}
    </div>
  );
}

function formatTime(ms: number): string {
  const minutes = Math.floor(ms / 60000);
  const seconds = (ms % 60000) / 1000;
  if (minutes > 0) {
    return `${minutes}:${seconds.toFixed(3).padStart(6, "0")}`;
  }
  return `${seconds.toFixed(3)}s`;
}

export default DriverPanel;