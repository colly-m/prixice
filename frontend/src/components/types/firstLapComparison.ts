export interface LapComparisonData {
  driverCode: string;
  driverName: string;
  teamColor: string;
  scenario: 1 | 2 | 3 | 4;
  
  // Driver's lap 1 time
  lap1TimeMs: number;
  lap1Valid: boolean;
  
  // Scenario-specific benchmark
  benchmarkTimeMs: number;
  benchmarkLabel: string;
  benchmarkSource: string;
  
  // Rival data (for scenario 4)
  rivalCode?: string;
  rivalName?: string;
  rivalLap1TimeMs?: number;
  rivalLap1Valid?: boolean;
  
  // Computed
  deltaMs: number;
  deltaPercent: number;
  isFaster: boolean;
  status: 'resolved' | 'pending' | 'no-data';
}

export interface FirstLapComparisonProps {
  raceId: string;
  telemetry: RaceTelemetryData | null;
  drivers: Array<{ driverHash: string; driverCode: string }>;
  onMarketSelect?: (driverCode: string, scenario: number) => void;
  selectedMarket?: { driverCode: string; scenario: number } | null;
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

export interface RaceControlEvent {
  time: number;
  lap: number;
  category: string;
  message: string;
  flag: string;
  scope?: string;
  reason?: string;
}

export interface FormationBenchmark {
  driverCode: string;
  timeMs: number;
  source: string;
}

export interface FieldBenchmark {
  averageLap1Ms: number;
  validDrivers: number;
  excludedDrivers: string[];
}

export interface RivalMapping {
  driverCode: string;
  rivalCode: string;
}