import { useState, useEffect, useMemo } from "react";
import { useStrategyStore } from "../stores/strategyStore";
import { api, type RaceTelemetryData, type TrackStatusRecord } from "../services/api";
import { StrategyProcessor } from "../services/strategyProcessor";
import type { LiveDriverLap, LiveEvent } from "../stores/strategyStore";
import type { DriverInfo, RaceControlEvent } from "../components/types/strategy";
import TireStintTimeline from "./strategy/TireStintTimeline";
import PitStopTable from "./strategy/PitStopTable";
import ConstructorComparison from "./strategy/ConstructorComparison";
import SafetyCarTimeline from "./race/SafetyCarTimeline";
import RaceControlEvents from "./race/RaceControlEvents";
import StintSummary from "./race/StintSummary";
import LiveRaceStatus from "./race/LiveRaceStatus";
import LiveEventFeed from "./race/LiveEventFeed";
import type { ActiveTab } from "./types/strategy";
import { useShallow } from "zustand/shallow";

export interface SidePanelProps {
  raceId: string | null;
}

interface WeatherData {
  weather: Array<Record<string, unknown>>;
  note?: string;
  error?: string;
}

export function SidePanel({ raceId }: SidePanelProps) {
  const {
    telemetry,
    setTelemetry,
    setSelectedLap,
    selectedLap: storeSelectedLap,
    streamProgress,
  } = useStrategyStore(
    useShallow((s) => ({
      telemetry: s.telemetry,
      setTelemetry: s.setTelemetry,
      setSelectedLap: s.setSelectedLap,
      selectedLap: s.selectedLap,
      streamProgress: s.streamProgress,
    }))
  );

  // Live telemetry is disabled for SidePanel to prevent update loops during
  // replay mode. DeltaGrid still receives live frames via useLiveTelemetry.
  const liveTelemetry: Record<string, LiveDriverLap[]> = {};
  const liveEvents: LiveEvent[] = [];

  const [activeTab, setActiveTab] = useState<ActiveTab>("strategy");
  const [isLoading, setIsLoading] = useState(false);
  const [weather, setWeather] = useState<WeatherData | null>(null);
  const [weatherLoading, setWeatherLoading] = useState(false);

  const selectedLap = storeSelectedLap;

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
        console.error("Failed to fetch strategy telemetry:", err);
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
  }, [raceId, setTelemetry]);

  useEffect(() => {
    if (!raceId) {
      setWeather(null);
      return;
    }

    setWeatherLoading(true);
    api
      .getWeather(raceId)
      .then((data) => {
        setWeather(data as WeatherData);
      })
      .catch((err) => {
        console.error("Failed to fetch weather:", err);
        setWeather(null);
      })
      .finally(() => setWeatherLoading(false));
  }, [raceId]);

  const strategyData = useMemo(() => {
    if (!telemetry) return null;

    // Pre-compute all strategy data ONCE (no streamProgress dependency)
    // Live components filter by streamProgress internally
    return {
      stints: StrategyProcessor.computeStints(telemetry),
      pitStops: StrategyProcessor.computePitStops(telemetry),
      constructorAvg: StrategyProcessor.computeConstructorAverages(telemetry),
      driversInfo: StrategyProcessor.getDriversInfo(telemetry),
      trackStatusEvents: StrategyProcessor.getTrackStatusEvents(telemetry, telemetry.total_laps),
      raceControlEvents: StrategyProcessor.getRaceControlEvents(telemetry),
    };
  }, [telemetry]);

  const weatherInfo = useMemo(() => {
    if (!weather || weather.error) return null;

    const weatherRecords = weather.weather || [];
    if (weatherRecords.length === 0) return null;

    const latest = weatherRecords[weatherRecords.length - 1];
    const trackTemp = (latest?.TrackTemp as number) || (latest?.track_temp as number) || null;
    const airTemp = (latest?.AirTemp as number) || (latest?.air_temp as number) || null;
    const rainfall = weatherRecords.reduce(
      (sum: number, w: Record<string, unknown>) => sum + ((w.Rainfall as number) || (w.rainfall as number) || 0),
      0
    );
    const windSpeed = (latest?.WindSpeed as number) || (latest?.wind_speed as number) || null;

    let impact = "";
    const trackTempNum = trackTemp || 0;
    if (trackTempNum > 35) {
      impact = "High degradation expected - consider shorter stints";
    } else if (trackTempNum < 20) {
      impact = "Low degradation - long stints possible";
    } else if (trackTempNum > 0) {
      impact = "Moderate degradation - standard strategy window";
    } else {
      impact = "Weather data unavailable";
    }

    return { trackTemp, airTemp, rainfall, windSpeed, impact };
  }, [weather]);

  if (isLoading || !telemetry) {
    return (
      <aside className="side-panel">
        <div className="panel-header">
          <h3>Strategy Panel</h3>
        </div>
        <div className="panel-loading">
          {isLoading ? "Loading strategy data..." : "Select a race to view strategy"}
        </div>
      </aside>
    );
  }

  return (
    <aside className="side-panel">
      <div className="panel-header">
        <h3>Strategy Panel</h3>
        <div className="panel-tabs">
          <button
            className={activeTab === "strategy" ? "active" : ""}
            onClick={() => setActiveTab("strategy")}
          >
            Strategy
          </button>
          <button
            className={activeTab === "race" ? "active" : ""}
            onClick={() => setActiveTab("race")}
          >
            Race Context
          </button>
        </div>
      </div>

      {activeTab === "strategy" && strategyData && (
        <>
          {streamProgress > 0 && (
            <LiveRaceStatus
              telemetry={telemetry}
              stints={strategyData.stints}
              pitStops={strategyData.pitStops}
              driversInfo={strategyData.driversInfo}
              streamProgress={streamProgress}
              totalLaps={telemetry.total_laps}
              liveTelemetry={liveTelemetry}
            />
          )}
          <StintSummary
            stints={strategyData.stints}
            pitStops={strategyData.pitStops}
            telemetry={telemetry}
            streamProgress={streamProgress}
            liveTelemetry={liveTelemetry}
          />
          <LiveEventFeed
            telemetry={telemetry}
            stints={strategyData.stints}
            pitStops={strategyData.pitStops}
            streamProgress={streamProgress}
            totalLaps={telemetry.total_laps}
            raceControlEvents={strategyData.raceControlEvents}
            liveEvents={liveEvents}
          />
          <TireStintTimeline
            stints={strategyData.stints}
            driversInfo={strategyData.driversInfo}
            totalLaps={telemetry.total_laps}
            streamProgress={streamProgress}
            selectedLap={selectedLap}
            onSelectLap={setSelectedLap}
          />
          <PitStopTable
            pitStops={strategyData.pitStops}
            streamProgress={streamProgress}
            totalLaps={telemetry.total_laps}
            liveEvents={liveEvents}
          />
          <ConstructorComparison data={strategyData.constructorAvg} />
        </>
      )}

      {activeTab === "race" && strategyData && (
        <>
          {streamProgress > 0 && (
            <LiveRaceStatus
              telemetry={telemetry}
              stints={strategyData.stints}
              pitStops={strategyData.pitStops}
              driversInfo={strategyData.driversInfo}
              streamProgress={streamProgress}
              totalLaps={telemetry.total_laps}
              liveTelemetry={liveTelemetry}
            />
          )}
          {weatherLoading ? (
            <div className="weather-section">
              <h4>Weather</h4>
              <div className="weather-loading">Loading weather data...</div>
            </div>
          ) : weatherInfo ? (
            <div className="weather-section">
              <h4>Weather</h4>
              <div className="weather-grid">
                <div className="weather-item">
                  <span>Track Temp</span>
                  <span>{weatherInfo.trackTemp}°C</span>
                </div>
                <div className="weather-item">
                  <span>Air Temp</span>
                  <span>{weatherInfo.airTemp}°C</span>
                </div>
                <div className="weather-item">
                  <span>Rainfall</span>
                  <span>{weatherInfo.rainfall}mm</span>
                </div>
                <div className="weather-item">
                  <span>Wind Speed</span>
                  <span>{weatherInfo.windSpeed} m/s</span>
                </div>
                <div className="weather-impact">
                  <span>Strategy Impact</span>
                  <span>{weatherInfo.impact}</span>
                </div>
              </div>
            </div>
          ) : (
            <div className="weather-section">
              <h4>Weather</h4>
              <p className="no-weather-data">No weather data available</p>
            </div>
          )}

          <SafetyCarTimeline
            trackStatuses={telemetry.track_statuses as TrackStatusRecord[]}
            totalLaps={telemetry.total_laps}
          />
           <RaceControlEvents
             events={strategyData.raceControlEvents}
             liveEvents={liveEvents}
           />
        </>
      )}
    </aside>
  );
}

export default SidePanel;
