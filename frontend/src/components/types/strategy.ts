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

export interface TireStint {
  driver: string;
  compound: string;
  compoundColor: string;
  startLap: number;
  endLap: number;
  lapCount: number;
  startTyreLife: number;
  endTyreLife: number;
  avgLapTimeMs: number;
  minLapTimeMs: number;
  degradation: number;
  pitStopLap: number | null;
}

export interface PitStop {
  lap: number;
  driver: string;
  fromCompound: string;
  toCompound: string;
  fromTyreLife: number;
  toTyreLife: number;
  pitDeltaSeconds: number;
  timeLostSeconds: number;
  pitInLap: number | null;
  pitOutLap: number | null;
}

export interface ConstructorStrategy {
  teamName: string;
  teamColor: string;
  drivers: string[];
  avgLapTimeMs: number;
  totalValidLaps: number;
  stintCount: number;
  pitStopCount: number;
  positionsGained: number;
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

export interface WeatherSnapshot {
  trackTemp: number;
  airTemp: number;
  rainfall: number;
  windSpeed: number;
  rainState: 'DRY' | 'RAINING' | 'DRYING';
}

export interface StrategyTelemetryData {
  race_id: string;
  year: number;
  round: number;
  circuit: string;
  total_laps: number;
  driver_lap_times: Record<string, import('../../services/api').DriverLapTime[]>;
  fastest_laps: import('../../services/api').TelemetryLapRecord[];
  results: Array<Record<string, unknown>>;
  track_statuses: import('../../services/api').TrackStatusRecord[];
  drivers_info?: DriverInfo[];
  race_control_events?: RaceControlEvent[];
}

export type ActiveTab = 'strategy' | 'race';
