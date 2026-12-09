import { create } from 'zustand';
import type { RaceTelemetryData, DriverLapTime } from '../services/api';

export type LiveEventType = 'lap_complete' | 'pit_stop' | 'compound_change' | 'position_change' | 'race_control' | 'track_status';

export interface LiveEvent {
  id: string;
  lap: number;
  driver: string;
  type: LiveEventType;
  message: string;
  timestamp: number; // epoch seconds (from frame time)
  isNew: boolean;
}

export interface LiveDriverLap extends DriverLapTime {
  timestamp: number; // wall-clock when frame arrived
}

export interface StrategyState {
  raceId: string | null;
  telemetry: RaceTelemetryData | null;
  streamProgress: number;
  selectedLap: number | null;
  liveTelemetry: Record<string, LiveDriverLap[]>;
  liveEvents: LiveEvent[];
  setTelemetry: (data: RaceTelemetryData | null) => void;
  setStreamProgress: (progress: number) => void;
  setSelectedLap: (lap: number | null) => void;
  setRaceId: (id: string | null) => void;
  addLiveFrame: (frame: unknown) => void;
  clearLiveTelemetry: () => void;
}

function getDriverPrevStint(
  liveTelemetry: Record<string, LiveDriverLap[]>,
  driver: string,
  lap: number
): LiveDriverLap | null {
  const laps = liveTelemetry[driver];
  if (!laps || laps.length === 0) return null;
  for (let i = laps.length - 1; i >= 0; i--) {
    if (laps[i].lap < lap) return laps[i];
  }
  return null;
}

let liveEventCounter = 0;

function processFrame(
  frame: unknown,
  state: {
    liveTelemetry: Record<string, LiveDriverLap[]>;
    liveEvents: LiveEvent[];
    streamProgress: number;
    selectedLap: number | null;
    telemetry: RaceTelemetryData | null;
  }
): { liveTelemetry: Record<string, LiveDriverLap[]>; liveEvents: LiveEvent[]; streamProgress: number } {
  const newEvents: LiveEvent[] = [];
  const ts = Date.now();

  if (frame && typeof frame === 'object' && 'session_data' in frame) {
    const sd = (frame as Record<string, unknown>).session_data as Record<string, unknown>;
    const driver = (sd?.driver as string) || '';
    const lap = (sd?.lap as number) | 0;
    const tyre = (sd?.tyre as string) || '';
    const tyre_life = (sd?.tyre_life as number) || 0;
    const position = (sd?.position as number) || null;
    const pit_in = (sd?.pit_in as number) != null ? Number(sd?.pit_in) : null;
    const pit_out = (sd?.pit_out as number) != null ? Number(sd?.pit_out) : null;
    const time_ms = (sd?.lap_time_ms as number) || (sd?.time_ms as number) || 0;

    if (!driver || lap <= 0) return state;

    const prevLap = getDriverPrevStint(state.liveTelemetry, driver, lap);

  const liveLap: LiveDriverLap = {
      lap,
      time_ms,
      driver,
      valid: true,
      tyre,
      tyre_life,
      pit_in: null,
      pit_out: null,
      position: position,
      timestamp: Date.now(),
    };

    const nextTelemetry = { ...state.liveTelemetry };
    if (!nextTelemetry[driver]) nextTelemetry[driver] = [];

    nextTelemetry[driver].push(liveLap);
    if (nextTelemetry[driver].length > 100) {
      nextTelemetry[driver] = nextTelemetry[driver].slice(-100);
    }

    // --- Event detection ---

    // Compound change (new stint) — tyre changed from previous lap
    if (prevLap && prevLap.tyre && tyre && prevLap.tyre !== tyre) {
      newEvents.push({
        id: `compound-${driver}-${lap}-${liveEventCounter++}`,
        lap,
        driver,
        type: 'compound_change',
        message: `${driver} switched to ${tyre} (L${tyre_life})`,
        timestamp: ts,
        isNew: true,
      });
    }

    // Pit stop — pit_in and pit_out present on same lap
    if (pit_in != null && pit_out != null) {
      const delta = pit_out - pit_in;
      newEvents.push({
        id: `pit-${driver}-${lap}-${liveEventCounter++}`,
        lap,
        driver,
        type: 'pit_stop',
        message: `${driver} pitted: ${prevLap?.tyre || '?'} → ${tyre} (${delta.toFixed(1)}s stop)`,
        timestamp: ts,
        isNew: true,
      });
    }

    // Position change (significant — moved ≥ 1 position)
    if (prevLap && position != null && prevLap.position != null) {
      const delta_pos = (prevLap.position || 0) - (position || 0);
      if (Math.abs(delta_pos) >= 1) {
        newEvents.push({
          id: `pos-${driver}-${lap}-${liveEventCounter++}`,
          lap,
          driver,
          type: 'position_change',
          message: `${driver} moved ${delta_pos > 0 ? 'up' : 'down'} ${Math.abs(delta_pos)} to P${position}`,
          timestamp: ts,
          isNew: true,
        });
      }
    }

    const nextProgress = Math.max(state.streamProgress, lap);

    return {
      liveTelemetry: nextTelemetry,
      liveEvents: [...state.liveEvents, ...newEvents],
      streamProgress: nextProgress,
    };
  }

  // Handle direct lap field (fallback frame format)
  if (frame && typeof frame === 'object' && 'lap' in frame) {
    const lap = (frame as Record<string, unknown>).lap as number;
    if (typeof lap === 'number' && lap > 0) {
      return {
        ...state,
        streamProgress: Math.max(state.streamProgress, lap),
      };
    }
  }

  // Handle race control events from telemetry stream
  if (frame && typeof frame === 'object' && 'race_control' in frame) {
    const rc = (frame as Record<string, unknown>).race_control as Record<string, unknown>;
    newEvents.push({
      id: `rc-${rc.lap}-${rc.category}-${liveEventCounter++}`,
      lap: (rc.lap as number) || 0,
      driver: (rc.driver as string) || '',
      type: 'race_control',
      message: (rc.message as string) || (rc.category as string) || '',
      timestamp: ts,
      isNew: true,
    });
    return {
      ...state,
      liveEvents: [...state.liveEvents, ...newEvents],
    };
  }

  // Handle track status events from telemetry stream
  if (frame && typeof frame === 'object' && 'track_status' in frame) {
    const ts_data = (frame as Record<string, unknown>).track_status as Record<string, unknown>;
    const status = (ts_data?.status as string) || '';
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
    newEvents.push({
      id: `ts-${status}-${ts_data?.time}-${liveEventCounter++}`,
      lap: 0,
      driver: '',
      type: 'track_status',
      message: statusLabels[status] || `Track status: ${status}`,
      timestamp: ts,
      isNew: true,
    });
    return {
      ...state,
      liveEvents: [...state.liveEvents, ...newEvents],
    };
  }

  return state;
}

export const useStrategyStore = create<StrategyState>()((set, get) => ({
  raceId: null,
  telemetry: null,
  streamProgress: 0,
  selectedLap: null,
  liveTelemetry: {},
  liveEvents: [],

  setTelemetry: (data) => set({ telemetry: data }),
  setStreamProgress: (progress) => set({ streamProgress: progress }),
  setSelectedLap: (lap) => set({ selectedLap: lap }),
  setRaceId: (id) => set({ raceId: id }),

  addLiveFrame: (frame: unknown) => {
    const prev = get();
    const result = processFrame(frame, {
      liveTelemetry: prev.liveTelemetry,
      liveEvents: prev.liveEvents,
      streamProgress: prev.streamProgress,
      selectedLap: prev.selectedLap,
      telemetry: prev.telemetry,
    });
    if (
      result.liveTelemetry !== prev.liveTelemetry ||
      result.liveEvents !== prev.liveEvents ||
      result.streamProgress !== prev.streamProgress
    ) {
      set({
        liveTelemetry: result.liveTelemetry,
        liveEvents: result.liveEvents,
        streamProgress: result.streamProgress,
      });
    }
  },

  clearLiveTelemetry: () => {
    liveEventCounter = 0;
    set({ liveTelemetry: {}, liveEvents: [], streamProgress: 0 });
  },
}));
