import { useMemo, useState } from "react";
import type {
  LapComparisonData,
  FirstLapComparisonProps,
  RaceTelemetryData,
  DriverInfo,
  DriverLapTime,
  QualifyingTime,
} from "./types/firstLapComparison";

const SCENARIO_QUALIFYING = 1;
const SCENARIO_FORMATION = 2;
const SCENARIO_FIELD = 3;
const SCENARIO_RIVAL = 4;

const SCENARIO_LABELS = {
  [SCENARIO_QUALIFYING]: { name: "vs Qualifying", short: "Quali", icon: "🏁" },
  [SCENARIO_FORMATION]: { name: "vs Formation Lap", short: "Formation", icon: "🚦" },
  [SCENARIO_FIELD]: { name: "vs Field Average", short: "Field Avg", icon: "📊" },
  [SCENARIO_RIVAL]: { name: "vs Rival", short: "Rival", icon: "⚔️" },
};

const SCENARIO_DESCRIPTIONS = {
  [SCENARIO_QUALIFYING]: "Driver's first race lap vs their qualifying lap",
  [SCENARIO_FORMATION]: "Driver's first timed lap vs formation lap benchmark",
  [SCENARIO_FIELD]: "Driver's first lap vs field average first lap",
  [SCENARIO_RIVAL]: "Driver's first lap vs selected rival's first lap",
};

const DEFAULT_FORMATION_BENCHMARKS: Record<string, number> = {
  VER: 95000,
  PER: 95000,
  HAM: 96000,
  RUS: 96000,
  LEC: 94000,
  SAI: 94000,
  NOR: 95000,
  PIA: 95000,
  ALO: 97000,
  STR: 97000,
  GAS: 96000,
  OCO: 96000,
  TSU: 98000,
  RIC: 98000,
  ALB: 97000,
  SAR: 97000,
  MAG: 98000,
  HUL: 98000,
  BOT: 98000,
  ZHO: 98000,
};

const DEFAULT_RIVAL_MAP: Record<string, string> = {
  VER: "PER",
  PER: "VER",
  HAM: "RUS",
  RUS: "HAM",
  LEC: "SAI",
  SAI: "LEC",
  NOR: "PIA",
  PIA: "NOR",
  ALO: "STR",
  STR: "ALO",
  GAS: "OCO",
  OCO: "GAS",
  TSU: "RIC",
  RIC: "TSU",
  ALB: "SAR",
  SAR: "ALB",
  MAG: "HUL",
  HUL: "MAG",
  BOT: "ZHO",
  ZHO: "BOT",
};

function formatTime(ms: number): string {
  const minutes = Math.floor(ms / 60000);
  const seconds = (ms % 60000) / 1000;
  if (minutes > 0) {
    return `${minutes}:${seconds.toFixed(3).padStart(6, "0")}`;
  }
  return `${seconds.toFixed(3)}s`;
}

function formatDelta(ms: number): string {
  const sign = ms < 0 ? "-" : "+";
  const abs = Math.abs(ms);
  const seconds = (abs % 60000) / 1000;
  const minutes = Math.floor(abs / 60000);
  if (minutes > 0) {
    return `${sign}${minutes}:${seconds.toFixed(3).padStart(6, "0")}`;
  }
  return `${sign}${seconds.toFixed(3)}s`;
}

function getDriverColor(teamColor: string): string {
  const colors: Record<string, string> = {
    red: "#DC143C",
    "ferrari": "#DC143C",
    "mercedes": "#00D2BE",
    "mclaren": "#FF8700",
    "alpine": "#0090FF",
    "aston martin": "#006F62",
    "williams": "#005AFF",
    "rb": "#1E41FF",
    "kick sauber": "#52E252",
    "haas": "#FFFFFF",
    "default": "#888888",
  };
  return colors[teamColor.toLowerCase()] || colors.default;
}

export function FirstLapComparison({
  raceId,
  telemetry,
  drivers,
  onMarketSelect,
  selectedMarket,
}: FirstLapComparisonProps) {
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
  const [selectedScenario, setSelectedScenario] = useState<number | null>(null);

  const comparisonData = useMemo((): LapComparisonData[] => {
    if (!telemetry || !drivers.length) return [];

    const { driver_lap_times, qualifying_times, drivers_info } = telemetry;
    const results: LapComparisonData[] = [];

    const driverInfoMap = new Map<string, DriverInfo>();
    if (drivers_info) {
      drivers_info.forEach((d) => driverInfoMap.set(d.code, d));
    }

    const fieldBenchmark = calculateFieldBenchmark(driver_lap_times);

    for (const driver of drivers) {
      const driverLaps = driver_lap_times[driver.driverCode];
      const lap1 = driverLaps?.find((l) => l.lap === 1);
      const driverInfo = driverInfoMap.get(driver.driverCode);
      
      if (!lap1 || !lap1.valid) {
        for (const scenarioId of [SCENARIO_QUALIFYING, SCENARIO_FORMATION, SCENARIO_FIELD, SCENARIO_RIVAL] as const) {
          results.push(createNoDataComparison(driver, driverInfo, scenarioId));
        }
        continue;
      }

      const lap1Time = lap1.time_ms;

      // Scenario 1: vs Qualifying
      const qualiData = qualifying_times?.[driver.driverCode];
      if (qualiData) {
        results.push(createComparison(
          driver,
          driverInfo,
          SCENARIO_QUALIFYING,
          lap1Time,
          qualiData.time_ms,
          "Qualifying Lap",
          `Q${qualiData.lap_number} (${qualiData.compound})`
        ));
      } else {
        results.push(createNoDataComparison(driver, driverInfo, SCENARIO_QUALIFYING));
      }

      // Scenario 2: vs Formation Benchmark
      const formationTime = DEFAULT_FORMATION_BENCHMARKS[driver.driverCode] || 97000;
      results.push(createComparison(
        driver,
        driverInfo,
        SCENARIO_FORMATION,
        lap1Time,
        formationTime,
        "Formation Benchmark",
        "Pre-race benchmark"
      ));

      // Scenario 3: vs Field Average
      if (fieldBenchmark.validDrivers > 0) {
        results.push(createComparison(
          driver,
          driverInfo,
          SCENARIO_FIELD,
          lap1Time,
          fieldBenchmark.averageLap1Ms,
          "Field Average Lap 1",
          `${fieldBenchmark.validDrivers} drivers`
        ));
      } else {
        results.push(createNoDataComparison(driver, driverInfo, SCENARIO_FIELD));
      }

      // Scenario 4: vs Rival
      const rivalCode = DEFAULT_RIVAL_MAP[driver.driverCode];
      if (rivalCode) {
        const rivalLaps = driver_lap_times[rivalCode];
        const rivalLap1 = rivalLaps?.find((l) => l.lap === 1);
        const rivalInfo = driverInfoMap.get(rivalCode);
        
        if (rivalLap1 && rivalLap1.valid) {
          results.push(createComparison(
            driver,
            driverInfo,
            SCENARIO_RIVAL,
            lap1Time,
            rivalLap1.time_ms,
            `vs ${rivalCode}`,
            rivalInfo ? rivalInfo.name : rivalCode,
            rivalCode,
            rivalInfo?.name,
            rivalLap1.time_ms,
            rivalLap1.valid
          ));
        } else {
          results.push(createNoDataComparison(driver, driverInfo, SCENARIO_RIVAL, rivalCode));
        }
      } else {
        results.push(createNoDataComparison(driver, driverInfo, SCENARIO_RIVAL));
      }
    }

    return results;
  }, [telemetry, drivers]);

  const filteredData = useMemo(() => {
    let data = comparisonData;
    if (selectedScenario) {
      data = data.filter((d) => d.scenario === selectedScenario);
    }
    return data;
  }, [comparisonData, selectedScenario]);

  const groupedByScenario = useMemo(() => {
    const groups: Record<number, LapComparisonData[]> = {};
    for (const item of filteredData) {
      if (!groups[item.scenario]) groups[item.scenario] = [];
      groups[item.scenario].push(item);
    }
    return groups;
  }, [filteredData]);

  const scenarios = useMemo(() => {
    const seen = new Set<number>();
    const result: number[] = [];
    for (const item of comparisonData) {
      if (!seen.has(item.scenario)) {
        seen.add(item.scenario);
        result.push(item.scenario);
      }
    }
    return result;
  }, [comparisonData]);

  return (
    <div className="first-lap-comparison">
      <div className="comparison-header">
        <h2>First Lap Comparison - {raceId}</h2>
        <div className="header-controls">
          <div className="scenario-filter">
            <button
              className={selectedScenario === null ? "active" : ""}
              onClick={() => setSelectedScenario(null)}
            >
              All Scenarios
            </button>
            {scenarios.map((scenario) => (
              <button
                key={scenario}
                className={selectedScenario === scenario ? "active" : ""}
                onClick={() => setSelectedScenario(scenario)}
              >
                {SCENARIO_LABELS[scenario as keyof typeof SCENARIO_LABELS].icon}
                {SCENARIO_LABELS[scenario as keyof typeof SCENARIO_LABELS].short}
              </button>
            ))}
          </div>
          <div className="view-toggle">
            <button
              className={viewMode === "grid" ? "active" : ""}
              onClick={() => setViewMode("grid")}
              title="Grid View"
            >
              ⊞
            </button>
            <button
              className={viewMode === "list" ? "active" : ""}
              onClick={() => setViewMode("list")}
              title="List View"
            >
              ☰
            </button>
          </div>
        </div>
      </div>

      {scenarios.map((scenario) => {
        const scenarioData = groupedByScenario[scenario];
        if (!scenarioData || scenarioData.length === 0) return null;
        
        const scenarioInfo = SCENARIO_LABELS[scenario as keyof typeof SCENARIO_LABELS];
        
        return (
          <div key={scenario} className="scenario-section">
            <div className="scenario-header">
              <div className="scenario-info">
                <span className="scenario-icon">{scenarioInfo.icon}</span>
                <div>
                  <h3>{scenarioInfo.name}</h3>
                  <p className="scenario-desc">{SCENARIO_DESCRIPTIONS[scenario as keyof typeof SCENARIO_DESCRIPTIONS]}</p>
                </div>
              </div>
              <span className="scenario-count">{scenarioData.length} drivers</span>
            </div>

            <div className={`comparison-grid ${viewMode}`}>
              {scenarioData.map((comparison) => (
                <ComparisonCard
                  key={`${comparison.driverCode}-${comparison.scenario}`}
                  comparison={comparison}
                  isSelected={selectedMarket?.driverCode === comparison.driverCode && selectedMarket?.scenario === comparison.scenario}
                  onClick={() => onMarketSelect?.(comparison.driverCode, comparison.scenario)}
                />
              ))}
            </div>
          </div>
        );
      })}

      {!telemetry && (
        <div className="no-data-message">
          <p>No telemetry data available for {raceId}</p>
        </div>
      )}

      {telemetry && !drivers.length && (
        <div className="no-data-message">
          <p>No drivers available for comparison</p>
        </div>
      )}

      {telemetry && drivers.length && comparisonData.length === 0 && (
        <div className="no-data-message">
          <p>Waiting for Lap 1 data...</p>
        </div>
      )}
    </div>
  );
}

function ComparisonCard({
  comparison,
  isSelected,
  onClick,
}: {
  comparison: LapComparisonData;
  isSelected: boolean;
  onClick: () => void;
}) {
  const { driverCode, driverName, teamColor, scenario, lap1TimeMs, benchmarkTimeMs, benchmarkLabel, benchmarkSource, rivalCode, rivalName, rivalLap1TimeMs, deltaMs, deltaPercent, isFaster, status } = comparison;
  
  const scenarioInfo = SCENARIO_LABELS[scenario];
  const teamColorHex = getDriverColor(teamColor);
  const deltaColor = isFaster ? "#00ff88" : "#ff6b6b";
  const deltaLabel = isFaster ? "FASTER" : "SLOWER";
  
  const cardStyle: React.CSSProperties = {
    borderLeftColor: teamColorHex,
  };

  return (
    <div
      className={`comparison-card ${status} ${isSelected ? "selected" : ""}`}
      style={cardStyle}
      onClick={onClick}
    >
      <div className="card-header">
        <div className="driver-info">
          <span className="driver-code" style={{ color: teamColorHex }}>{driverCode}</span>
          <span className="driver-name">{driverName || driverCode}</span>
        </div>
        <span className="scenario-badge">{scenarioInfo.short}</span>
      </div>

      <div className="comparison-main">
        <div className="time-comparison">
          <div className="time-row driver-time">
            <span className="time-label">Lap 1</span>
            <span className="time-value">{formatTime(lap1TimeMs)}</span>
          </div>
          
          <div className="time-row benchmark-time">
            <span className="time-label">{benchmarkLabel}</span>
            <span className="time-value">{formatTime(benchmarkTimeMs)}</span>
            <span className="time-source">{benchmarkSource}</span>
          </div>
          
          {rivalCode && rivalLap1TimeMs && (
            <div className="time-row rival-time">
              <span className="time-label">{rivalCode} Lap 1</span>
              <span className="time-value">{formatTime(rivalLap1TimeMs)}</span>
              <span className="time-source">{rivalName}</span>
            </div>
          )}
        </div>

        <div className="delta-display" style={{ borderLeftColor: deltaColor }}>
          <div className="delta-value" style={{ color: deltaColor }}>
            {formatDelta(deltaMs)}
          </div>
          <div className="delta-percent" style={{ color: deltaColor }}>
            {deltaPercent >= 0 ? "+" : ""}{deltaPercent.toFixed(2)}%
          </div>
          <div className="delta-verdict" style={{ background: deltaColor, color: "#000" }}>
            {deltaLabel}
          </div>
        </div>
      </div>

      <div className="card-footer">
        <span className={`status-badge ${status}`}>
          {status === "resolved" ? "✓ Resolved" : status === "pending" ? "⏳ Pending" : "✗ No Data"}
        </span>
        {isSelected && <span className="selection-indicator">▼ Selected</span>}
      </div>
    </div>
  );
}

function createComparison(
  driver: { driverHash: string; driverCode: string },
  driverInfo: DriverInfo | undefined,
  scenario: 1 | 2 | 3 | 4,
  lap1Time: number,
  benchmarkTime: number,
  benchmarkLabel: string,
  benchmarkSource: string,
  rivalCode?: string,
  rivalName?: string,
  rivalLap1Time?: number,
  rivalLap1Valid?: boolean
): LapComparisonData {
  const deltaMs = lap1Time - benchmarkTime;
  const deltaPercent = (deltaMs / benchmarkTime) * 100;
  const isFaster = deltaMs < 0;
  
  return {
    driverCode: driver.driverCode,
    driverName: driverInfo?.name || driver.driverCode,
    teamColor: driverInfo?.teamColor || "default",
    scenario,
    lap1TimeMs: lap1Time,
    lap1Valid: true,
    benchmarkTimeMs: benchmarkTime,
    benchmarkLabel,
    benchmarkSource,
    rivalCode,
    rivalName,
    rivalLap1TimeMs: rivalLap1Time,
    rivalLap1Valid,
    deltaMs,
    deltaPercent,
    isFaster,
    status: "resolved",
  };
}

function createNoDataComparison(
  driver: { driverHash: string; driverCode: string },
  driverInfo: DriverInfo | undefined,
  scenario: 1 | 2 | 3 | 4,
  rivalCode?: string
): LapComparisonData {
  const scenarioInfo = SCENARIO_LABELS[scenario];
  let benchmarkLabel = "";
  let benchmarkSource = "";
  
  switch (scenario) {
    case SCENARIO_QUALIFYING:
      benchmarkLabel = "Qualifying Lap";
      benchmarkSource = "No qualifying data";
      break;
    case SCENARIO_FORMATION:
      benchmarkLabel = "Formation Benchmark";
      benchmarkSource = "No benchmark set";
      break;
    case SCENARIO_FIELD:
      benchmarkLabel = "Field Average Lap 1";
      benchmarkSource = "No field data";
      break;
    case SCENARIO_RIVAL:
      benchmarkLabel = rivalCode ? `vs ${rivalCode}` : "vs Rival";
      benchmarkSource = "No rival data";
      break;
  }
  
  return {
    driverCode: driver.driverCode,
    driverName: driverInfo?.name || driver.driverCode,
    teamColor: driverInfo?.teamColor || "default",
    scenario,
    lap1TimeMs: 0,
    lap1Valid: false,
    benchmarkTimeMs: 0,
    benchmarkLabel,
    benchmarkSource,
    rivalCode,
    rivalName: rivalCode ? (driverInfo?.name || rivalCode) : undefined,
    deltaMs: 0,
    deltaPercent: 0,
    isFaster: false,
    status: "no-data",
  };
}

function calculateFieldBenchmark(driverLapTimes: Record<string, DriverLapTime[]>): { averageLap1Ms: number; validDrivers: number; excludedDrivers: string[] } {
  let totalTime = 0;
  let count = 0;
  const excluded: string[] = [];
  
  for (const [driverCode, laps] of Object.entries(driverLapTimes)) {
    const lap1 = laps.find((l) => l.lap === 1 && l.valid);
    if (lap1) {
      totalTime += lap1.time_ms;
      count++;
    } else {
      excluded.push(driverCode);
    }
  }
  
  return {
    averageLap1Ms: count > 0 ? totalTime / count : 0,
    validDrivers: count,
    excludedDrivers: excluded,
  };
}

export default FirstLapComparison;