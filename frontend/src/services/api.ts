import { API_BASE_URL } from "../config";

export const WS_BASE_URL = API_BASE_URL.replace(/^http/, "ws");

export function connectTelemetryStream(raceId: string): WebSocket {
  const ws = new WebSocket(`${WS_BASE_URL}/ws/telemetry/${raceId}`);
  ws.onopen = () => console.log(`Connected to telemetry stream for ${raceId}`);
  ws.onerror = (e) => console.warn(`Telemetry stream error for ${raceId}:`, e);
  return ws;
}

export interface LapTimeRecord {
  number: number;
  driverId: string;
  position: number;
  time: number;
  timestamp?: number;
}

export interface FastestLapRecord {
  lap: number;
  driverId: string;
  time: number;
  timestamp?: number;
}

export interface DriverLapTime {
  lap: number;
  time_ms: number;
  driver: string;
  valid: boolean;
  tyre: string;
  tyre_life: number;
  pit_in: number | null;
  pit_out: number | null;
  position: number | null;
}

export interface TelemetryLapRecord {
  lap: number;
  driver: string;
  time_ms: number;
}

export interface TrackStatusRecord {
  status: string;
  time: number;
  end_time: number | null;
}

export interface QualifyingTime {
  time_ms: number;
  lap_number: number;
  compound: string;
}

export interface RaceTelemetryData {
  race_id: string;
  year: number;
  round: number;
  circuit: string;
  total_laps: number;
  driver_lap_times: Record<string, DriverLapTime[]>;
  fastest_laps: TelemetryLapRecord[];
  results: Array<Record<string, unknown>>;
  track_statuses: TrackStatusRecord[];
  drivers_info?: DriverInfo[];
  race_control_events?: RaceControlEvent[];
  qualifying_times?: Record<string, QualifyingTime>;
}

export interface DriverInfo {
  code: string;
  name: string;
  team: string;
  teamColor: string;
  driverNumber: number;
  constructorId: string;
  position: number;
  status: string;
}

export interface RaceControlEvent {
  time: number;
  lap: number;
  category: string;
  message: string;
  flag: string;
  scope?: string;
  reason?: string;
}

export interface WeatherData {
  race_id: string;
  weather: Array<Record<string, unknown>>;
  note?: string;
  error?: string;
}

export interface RaceData {
  race_id: string;
  circuit: string;
  year: number;
  round: number;
  laps: LapTimeRecord[];
  fastest_laps: FastestLapRecord[];
  results: Array<Record<string, unknown>>;
}

export interface ScheduleRecord {
  season: number;
  round: number;
  raceName: string;
  raceDate: string;
  circuitId: string;
  circuitName: string;
  locality: string;
  country: string;
}

export interface DriverRecord {
  driverId: string;
  givenName: string;
  familyName: string;
  driverCode: string;
  teamName?: string;
  driverNumber?: number;
}

export interface DriverStanding {
  driverId: string;
  givenName: string;
  familyName: string;
  teamName: string;
  points: number;
  position: number;
}

export interface ConstructorStanding {
  constructorId: string;
  name: string;
  points: number;
  position: number;
}

export interface StandingsData {
  drivers: DriverStanding[];
  constructors: ConstructorStanding[];
  season: number;
}

export interface HistoricalResult {
  season: number;
  round: number;
  position: number;
  points: number;
  status: string;
  constructorName: string;
  driverId: string;
  givenName: string;
  familyName: string;
}

export const api = {
  async getRaceData(raceId: string): Promise<RaceData> {
    const resp = await fetch(`${API_BASE_URL}/api/data/races/${raceId}`);
    if (!resp.ok) throw new Error(`API error: ${resp.status}`);
    return resp.json();
  },

  async getSchedule(year: number): Promise<ScheduleRecord[]> {
    const resp = await fetch(`${API_BASE_URL}/api/data/schedule/${year}`);
    if (!resp.ok) throw new Error(`API error: ${resp.status}`);
    return resp.json();
  },

  async getDrivers(): Promise<DriverRecord[]> {
    const resp = await fetch(`${API_BASE_URL}/api/data/drivers`);
    if (!resp.ok) throw new Error(`API error: ${resp.status}`);
    return resp.json();
  },

  async getStandings(season: number): Promise<StandingsData> {
    const resp = await fetch(`${API_BASE_URL}/api/data/standings/${season}`);
    if (!resp.ok) throw new Error(`API error: ${resp.status}`);
    return resp.json();
  },

  async getDriverHistory(driverId: string, limit = 10): Promise<HistoricalResult[]> {
    const resp = await fetch(`${API_BASE_URL}/api/data/driver-history/${driverId}?limit=${limit}`);
    if (!resp.ok) throw new Error(`API error: ${resp.status}`);
    return resp.json();
  },

  async getRaceTelemetry(raceId: string): Promise<RaceTelemetryData> {
    const resp = await fetch(`${API_BASE_URL}/api/data/races/${raceId}/telemetry`);
    if (!resp.ok) throw new Error(`API error: ${resp.status}`);
    const data = await resp.json();
    if (data.error) throw new Error(data.error);
    return data as RaceTelemetryData;
  },

  async getWeather(raceId: string): Promise<WeatherData> {
    const resp = await fetch(`${API_BASE_URL}/api/data/weather/${raceId}`);
    if (!resp.ok) throw new Error(`API error: ${resp.status}`);
    return resp.json();
  },

  async getStrategyAnalysis(raceId: string): Promise<StrategyAnalysisResponse | null> {
    const resp = await fetch(`${API_BASE_URL}/api/data/races/${raceId}/strategy`);
    if (!resp.ok) return null;
    const data = await resp.json();
    if (data.error) return null;
    return data as StrategyAnalysisResponse;
  },
};

export interface StrategyAnalysisResponse {
  race_id: string;
  stints: Record<string, unknown[]>;
  pit_stops: unknown[];
  constructor_averages: Record<string, unknown>;
  driver_degradation: Record<string, unknown>;
}
