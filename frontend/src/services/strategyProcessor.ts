import type { RaceTelemetryData, DriverLapTime } from "./api";
import type { TireStint, PitStop, ConstructorStrategy, DriverInfo } from "../components/types/strategy";

const COMPOUND_COLORS: Record<string, string> = {
  SOFT: "#FF1801",
  MEDIUM: "#FDD900",
  HARD: "#FFFFFF",
  INTER: "#00A000",
  WET: "#0066CC",
  UNKNOWN: "#666666",
};

const FALLBACK_TEAM_COLORS: Record<string, string> = {
  "Red Bull Racing": "#0600EF",
  "Oracle Red Bull Racing": "#0600EF",
  "Ferrari": "#DC143C",
  "Mercedes": "#00A19C",
  "McLaren": "#FF8000",
  "Aston Martin": "#006F62",
  "ASTON MARTIN ARAMCO F1 TEAM": "#006F62",
  "Alpine": "#0090FF",
  "Williams": "#005AFF",
  "AlphaTauri": "#4B0082",
  "AlphaTauri Honda": "#4B0082",
  "Alfa Romeo": "#B10005",
  "Stake F1 Team": "#B10005",
  "Haas F1 Team": "#FFFFFF",
  "Kick Sauber": "#52C41A",
};

export class StrategyProcessor {
  static computeStints(
    telemetry: RaceTelemetryData,
    maxLap?: number
  ): Record<string, TireStint[]> {
    const result: Record<string, TireStint[]> = {};

    for (const [driver, laps] of Object.entries(telemetry.driver_lap_times)) {
      const driverLaps = (maxLap
        ? laps.filter((l) => l.lap <= maxLap)
        : laps
      ).filter((l) => l.valid && l.time_ms > 0);

      if (driverLaps.length === 0) continue;

      const stints: TireStint[] = [];
      let currentStint: Partial<TireStint> | null = null;

      for (let i = 0; i < driverLaps.length; i++) {
        const lap = driverLaps[i];
        const prevLap = i > 0 ? driverLaps[i - 1] : null;

        const isNewStint =
          !currentStint ||
          lap.tyre !== currentStint.compound ||
          (prevLap && lap.tyre_life <= prevLap.tyre_life);

        if (isNewStint) {
          if (currentStint) {
            stints.push(this._finalizeStint(currentStint));
          }
          currentStint = {
            driver,
            compound: lap.tyre,
            startLap: lap.lap,
            endLap: lap.lap,
            lapCount: 1,
            startTyreLife: lap.tyre_life,
            endTyreLife: lap.tyre_life,
            avgLapTimeMs: lap.time_ms,
            minLapTimeMs: lap.time_ms,
            degradation: 0,
            pitStopLap: prevLap?.pit_out != null ? prevLap.lap : null,
          };
        } else {
          if (!currentStint) continue;
          currentStint.endLap = lap.lap;
          currentStint.lapCount! += 1;
          currentStint.endTyreLife = lap.tyre_life;

          const stintLaps = driverLaps.slice(
            driverLaps.findIndex((l) => l.lap === currentStint!.startLap),
            i + 1
          );
          const times = stintLaps.map((l) => l.time_ms);
          currentStint.avgLapTimeMs = Math.round(
            times.reduce((a, b) => a + b, 0) / times.length
          );
          currentStint.minLapTimeMs = Math.min(...times);
        }
      }

      if (currentStint) {
        stints.push(this._finalizeStint(currentStint));
      }

      result[driver] = stints;
    }

    return result;
  }

  static computePitStops(telemetry: RaceTelemetryData): PitStop[] {
    const pitStops: PitStop[] = [];

    for (const [driver, laps] of Object.entries(telemetry.driver_lap_times)) {
      for (let i = 0; i < laps.length; i++) {
        const lap = laps[i];
        if (lap.pit_in != null && lap.pit_out != null) {
          const deltaSeconds = lap.pit_out - lap.pit_in;
          const prevLap = i > 0 ? laps[i - 1] : null;
          const prevLapTimeSec = prevLap?.time_ms ? prevLap.time_ms / 1000 : 0;
          const timeLost = deltaSeconds - prevLapTimeSec;

          pitStops.push({
            lap: lap.lap,
            driver,
            fromCompound: prevLap?.tyre || "UNKNOWN",
            toCompound: lap.tyre,
            fromTyreLife: prevLap?.tyre_life || 0,
            toTyreLife: lap.tyre_life,
            pitDeltaSeconds: deltaSeconds,
            timeLostSeconds: timeLost,
            pitInLap: prevLap?.lap || null,
            pitOutLap: lap.lap,
          });
        }
      }
    }

    return pitStops.sort((a, b) => a.lap - b.lap || a.driver.localeCompare(b.driver));
  }

  static computeConstructorAverages(
    telemetry: RaceTelemetryData
  ): ConstructorStrategy[] {
    const driverToTeam: Record<string, string> = {};

    for (const r of telemetry.results) {
      const code = (r as unknown as Record<string, unknown>).Abbreviation as string;
      const team = (r as unknown as Record<string, unknown>).TeamName as string;
      if (code && team) {
        driverToTeam[code] = team;
      }
    }

    const teamData: Record<string, {
      drivers: Set<string>;
      times: number[];
      stints: number;
    }> = {};

    const allStints = this.computeStints(telemetry);
    for (const [driver, stints] of Object.entries(allStints)) {
      const team = driverToTeam[driver];
      if (!team) continue;
      if (!teamData[team]) {
        teamData[team] = { drivers: new Set(), times: [], stints: 0 };
      }
      teamData[team].drivers.add(driver);
      teamData[team].stints += stints.length;
      for (const stint of stints) {
        for (let lap = stint.startLap; lap <= stint.endLap; lap++) {
          teamData[team].times.push(stint.avgLapTimeMs);
        }
      }
    }

    for (const [driver, laps] of Object.entries(telemetry.driver_lap_times)) {
      const team = driverToTeam[driver];
      if (!team) continue;
      if (!teamData[team]) {
        teamData[team] = { drivers: new Set(), times: [], stints: 0 };
      }
      teamData[team].drivers.add(driver);
      for (const lap of laps) {
        if (lap.valid && lap.time_ms > 0) {
          teamData[team].times.push(lap.time_ms);
        }
      }
    }

    return Object.entries(teamData).map(([team, data]) => ({
      teamName: team,
      teamColor: FALLBACK_TEAM_COLORS[team] || "#888888",
      drivers: Array.from(data.drivers),
      avgLapTimeMs: data.times.length > 0
        ? Math.round(data.times.reduce((a, b) => a + b, 0) / data.times.length)
        : 0,
      totalValidLaps: data.times.length,
      stintCount: data.stints > 0 ? data.stints : Math.ceil(data.drivers.size),
      pitStopCount: data.stints > 0 ? Math.max(0, data.stints - data.drivers.size) : 0,
      positionsGained: this._computePositionsGained(team, telemetry),
    })).sort((a, b) => a.avgLapTimeMs - b.avgLapTimeMs);
  }

  static getDriversInfo(telemetry: RaceTelemetryData): DriverInfo[] {
    if ((telemetry as unknown as Record<string, unknown>).drivers_info) {
      return (telemetry as unknown as Record<string, unknown>).drivers_info as DriverInfo[];
    }

    const driverToTeam: Record<string, string> = {};
    for (const r of telemetry.results) {
      const code = (r as unknown as Record<string, unknown>).Abbreviation as string;
      const team = (r as unknown as Record<string, unknown>).TeamName as string;
      if (code && team) {
        driverToTeam[code] = team;
      }
    }

    return Object.keys(telemetry.driver_lap_times).map((code) => ({
      code,
      name: code,
      team: driverToTeam[code] || "Unknown",
      teamColor: FALLBACK_TEAM_COLORS[driverToTeam[code] || ""] || "#888888",
      driverNumber: 0,
      constructorId: code,
      position: 0,
      status: "Active",
    }));
  }

  static getTrackStatusEvents(telemetry: RaceTelemetryData, totalLaps: number): Array<{
    lap: number;
    time: number;
    status: string;
    label: string;
    end_time: number | null;
    duration: number;
    color: string;
  }> {
    const statusLabels: Record<string, string> = {
      "1": "Green Flag",
      "2": "Yellow Flag",
      "3": "Red Flag",
      "4": "Safety Car",
      "5": "VSC",
      "6": "Start",
      "7": "VSC End",
      "8": "SC End",
    };
    const statusColors: Record<string, string> = {
      "1": "#00ff88",
      "2": "#FDD900",
      "3": "#ff1801",
      "4": "#ff9e00",
      "5": "#00ff88",
      "6": "#00ff88",
      "7": "#00ff88",
      "8": "#ff9e00",
    };

    return telemetry.track_statuses.map((ts) => {
      const lap = totalLaps > 0
        ? Math.max(1, Math.min(totalLaps, Math.round((ts.time / (telemetry.total_laps || 1)) * totalLaps * 0.012)))
        : 0;
      return {
        lap,
        time: ts.time,
        status: ts.status,
        label: statusLabels[ts.status] || `Status ${ts.status}`,
        end_time: ts.end_time,
        duration: ts.end_time != null ? ts.end_time - ts.time : 0,
        color: statusColors[ts.status] || "#888",
      };
    });
  }

  static getRaceControlEvents(telemetry: RaceTelemetryData): Array<{
    time: number;
    lap: number;
    category: string;
    message: string;
    flag: string;
  }> {
    const events = (telemetry as unknown as Record<string, unknown>).race_control_events as any[] | undefined;
    if (!events || !Array.isArray(events)) return [];

    return events.map((e) => ({
      time: e.time || 0,
      lap: e.lap || 0,
      category: e.category || "",
      message: e.message || "",
      flag: e.flag || "",
    }));
  }

  private static _finalizeStint(partial: Partial<TireStint>): TireStint {
    return {
      driver: partial.driver!,
      compound: partial.compound!,
      compoundColor: COMPOUND_COLORS[partial.compound!] || "#666666",
      startLap: partial.startLap!,
      endLap: partial.endLap!,
      lapCount: partial.lapCount!,
      startTyreLife: partial.startTyreLife!,
      endTyreLife: partial.endTyreLife!,
      avgLapTimeMs: partial.avgLapTimeMs!,
      minLapTimeMs: partial.minLapTimeMs!,
      degradation: partial.degradation!,
      pitStopLap: partial.pitStopLap!,
    };
  }

  private static _computePositionsGained(
    team: string,
    telemetry: RaceTelemetryData
  ): number {
    const driverToTeam: Record<string, string> = {};
    const gridPositions: Record<string, number> = {};

    for (const r of telemetry.results) {
      const code = (r as unknown as Record<string, unknown>).Abbreviation as string;
      const teamName = (r as unknown as Record<string, unknown>).TeamName as string;
      const gridPos = (r as unknown as Record<string, unknown>).GridPosition as number;
      const finishPos = (r as unknown as Record<string, unknown>).Position as number;

      if (code && teamName) {
        driverToTeam[code] = teamName;
      }
      if (code && finishPos && gridPos) {
        gridPositions[code] = gridPos;
      }
    }

    let positionsGained = 0;
    for (const [driver, driverTeam] of Object.entries(driverToTeam)) {
      if (driverTeam === team) {
        const finishPos = parseInt(
          (telemetry.results.find((r) =>
            (r as unknown as Record<string, unknown>).Abbreviation === driver
          ) as unknown as Record<string, unknown> | undefined)?.Position as string | undefined ?? "99", 10);
        const gridPos = gridPositions[driver] || finishPos;
        positionsGained += gridPos - finishPos;
      }
    }

    return positionsGained;
  }
}
