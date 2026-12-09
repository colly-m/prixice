import { LapTimeRecord, FastestLapRecord, RaceData } from "./api";

export interface ProcessedLapTime extends LapTimeRecord {
  timestamp: number;
  displayTimestamp: string;
}

export interface ProcessedFastestLap extends FastestLapRecord {
  timestamp: number;
}

export interface ProcessedData {
  race_id: string;
  circuit: string;
  year: number;
  round: number;
  laps: ProcessedLapTime[];
  fastest_laps: ProcessedFastestLap[];
  results: Array<Record<string, unknown>>;
  maxLap: number;
  totalDrivers: number;
}

export class DataProcessor {
  /**
   * Transform raw API data into chart-ready format.
   * Adds computed timestamps (cumulative lap time = simulated elapsed race time).
   * Validates and sorts data for correct chart positioning.
   */
  static process(data: RaceData): ProcessedData {
    const laps: ProcessedLapTime[] = [];

    const sortedLaps = [...data.laps].sort((a, b) => {
      if (a.driverId === b.driverId) {
        return a.number - b.number;
      }
      return a.driverId.localeCompare(b.driverId);
    });

    const driverCumTime: Record<string, number> = {};

    for (const lap of sortedLaps) {
      const lapTime = lap.time;
      if (!driverCumTime[lap.driverId]) {
        driverCumTime[lap.driverId] = 0;
      }
      driverCumTime[lap.driverId] += lapTime;

      laps.push({
        ...lap,
        timestamp: driverCumTime[lap.driverId],
        displayTimestamp: DataProcessor.formatTimestamp(driverCumTime[lap.driverId]),
      });
    }

    const driverFastest: Record<number, ProcessedFastestLap> = {};

    for (const fl of data.fastest_laps) {
      if (!driverFastest[fl.lap] || fl.time < driverFastest[fl.lap].time) {
        driverFastest[fl.lap] = {
          ...fl,
          timestamp: fl.timestamp || 0,
        };
      }
    }

    const fastest_laps = Object.values(driverFastest).sort((a, b) => a.lap - b.lap);

    if (fastest_laps.length > 0 && fastest_laps.every((f) => f.timestamp === 0)) {
      let runningTime = 0;
      for (const fl of fastest_laps) {
        runningTime += fl.time;
        fl.timestamp = runningTime;
      }
    }

    const driverIds = new Set(laps.map((l) => l.driverId));
    const maxLap = Math.max(...laps.map((l) => l.number), 0);

    return {
      race_id: data.race_id,
      circuit: data.circuit,
      year: data.year,
      round: data.round,
      laps,
      fastest_laps,
      results: data.results,
      maxLap,
      totalDrivers: driverIds.size,
    };
  }

  /**
   * Process a single new lap record (for simulated real-time / streaming).
   * Returns the processed record or null if invalid.
   */
  static processIncremental(
    lap: Partial<LapTimeRecord>,
    previousDriverTime: number = 0
  ): ProcessedLapTime | null {
    if (!lap.number || !lap.driverId || lap.time === undefined || lap.time === null) {
      return null;
    }

    const timestamp = previousDriverTime + lap.time;
    return {
      number: lap.number,
      driverId: lap.driverId,
      position: lap.position || 0,
      time: lap.time,
      timestamp,
      displayTimestamp: DataProcessor.formatTimestamp(timestamp),
    };
  }

  /**
   * Extract data up to a given lap number (for streaming simulation).
   */
  static sliceByLap(data: ProcessedData, maxLapNum: number): ProcessedData {
    const filteredLaps = data.laps.filter((l) => l.number <= maxLapNum);
    const filteredFastest = data.fastest_laps.filter((f) => f.lap <= maxLapNum);

    return {
      ...data,
      laps: filteredLaps,
      fastest_laps: filteredFastest,
      maxLap: maxLapNum,
    };
  }

  static formatTimestamp(seconds: number): string {
    const mins = Math.floor(seconds / 60);
    const secs = seconds - mins * 60;
    if (mins > 0) {
      return `${mins}:${secs.toFixed(3).padStart(6, "0")}`;
    }
    return `${secs.toFixed(3)}s`;
  }
}
