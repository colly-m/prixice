import { useMemo } from "react";
import type { PitStop, TireStint, ConstructorStrategy, RaceControlEvent } from "../types/strategy";
import type { RaceTelemetryData } from "../../services/api";
import type { LiveEvent } from "../../stores/strategyStore";

export interface LiveEventFeedProps {
  telemetry: RaceTelemetryData;
  stints: Record<string, TireStint[]>;
  pitStops: PitStop[];
  streamProgress: number;
  totalLaps: number;
  raceControlEvents: RaceControlEvent[];
  liveEvents?: LiveEvent[];
}

interface FeedEvent {
  id: string;
  lap: number;
  driver: string;
  type: "pit_stop" | "safety_car" | "compound_change" | "race_control";
  message: string;
  time: string;
  category: "strategy" | "race" | "info";
  isNew: boolean;
  lapTime: number; // for sorting
}

function formatTime(seconds: number): string {
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  const mins = Math.floor(seconds / 60);
  const secs = seconds - mins * 60;
  return `${mins}:${secs.toFixed(1)}s`;
}

function compoundEmoji(compound: string): string {
  switch (compound) {
    case "SOFT": return "";
    case "MEDIUM": return "";
    case "HARD": return "";
    case "INTER": return "";
    case "WET": return "";
    default: return "";
  }
}

function trackStatusLabel(status: string): string {
  const labels: Record<string, string> = {
    "1": "Green Flag",
    "2": "Yellow",
    "3": "Red Flag",
    "4": "Safety Car",
    "5": "VSC",
    "6": "Start",
    "7": "VSC End",
    "8": "SC End",
  };
  return labels[status] || `Status ${status}`;
}

const TRACK_STATUS_COLORS: Record<string, string> = {
  "1": "#00ff88",
  "2": "#FDD900",
  "3": "#ff1801",
  "4": "#ff9e00",
  "5": "#00B5FF",
  "6": "#00ff88",
  "7": "#00ff88",
  "8": "#ff9e00",
};

export default function LiveEventFeed({
  telemetry,
  stints,
  pitStops,
  streamProgress,
  totalLaps,
  raceControlEvents,
  liveEvents,
}: LiveEventFeedProps) {
  const events = useMemo((): FeedEvent[] => {
    const allEvents: FeedEvent[] = [];
    const avgLapTimeMs = 85000;

    // If we have live events from WebSocket, use them directly (already filtered by lap)
    if (liveEvents && liveEvents.length > 0) {
      return liveEvents
        .map((e): FeedEvent => ({
          id: e.id,
          lap: e.lap,
          driver: e.driver,
          type: e.type as 'pit_stop' | 'safety_car' | 'compound_change' | 'race_control',
          message: e.message,
          time: formatTime(e.timestamp / 1000),
          category: e.type === 'race_control' || e.type === 'track_status' ? 'race' : 'strategy',
          isNew: e.isNew,
          lapTime: e.lap,
        }))
        .sort((a, b) => a.lapTime - b.lapTime)
        .slice(0, 20);
    }

    // Fallback: filter pre-computed events by streamProgress
    if (streamProgress > 0) {
      pitStops
        .filter((ps) => ps.pitOutLap !== null && ps.pitOutLap <= streamProgress)
        .forEach((ps) => {
          allEvents.push({
            id: `pit-${ps.driver}-${ps.lap}`,
            lap: ps.lap,
            driver: ps.driver,
            type: "pit_stop",
            message: `${ps.driver} pitted: ${ps.fromCompound} \u2192 ${ps.toCompound} (lost ${ps.timeLostSeconds.toFixed(1)}s)`,
            time: formatTime(ps.lap * avgLapTimeMs / 1000),
            category: "strategy",
            isNew: ps.lap === streamProgress || ps.lap === streamProgress - 1,
            lapTime: ps.lap,
          });
        });

      // Upcoming pit stops (within next 5 laps)
      pitStops
        .filter(
          (ps) => (ps.pitOutLap ?? 0) > streamProgress && (ps.pitOutLap ?? 0) <= streamProgress + 5
        )
        .forEach((ps) => {
          allEvents.push({
            id: `upcoming-pit-${ps.driver}-${ps.lap}`,
            lap: ps.lap,
            driver: ps.driver,
            type: "pit_stop",
            message: `${ps.driver} approaching pit window: ${ps.fromCompound} \u2192 ${ps.toCompound}`,
            time: formatTime(ps.lap * avgLapTimeMs / 1000),
            category: "strategy",
            isNew: false,
            lapTime: ps.lap,
          });
        });

      // Compound changes (stint starts) for drivers who are in a new stint
      Object.entries(stints).forEach(([driver, driverStints]) => {
        driverStints.forEach((stint, idx) => {
          if (stint.startLap <= streamProgress && stint.startLap >= streamProgress - 3) {
            if (idx > 0) {
              allEvents.push({
                id: `compound-${driver}-${stint.startLap}`,
                lap: stint.startLap - 1,
                driver,
                type: "compound_change",
                message: `${driver} switched to ${stint.compound} for stint ${idx + 1}`,
                time: formatTime(stint.startLap * avgLapTimeMs / 1000),
                category: "strategy",
                isNew: stint.startLap === streamProgress,
                lapTime: stint.startLap,
              });
            }
          }
        });
      });
    }

    // Track status changes (SC, VSC) up to current progress
    if (telemetry.track_statuses) {
      const avgLapTimeSec = 85;
      telemetry.track_statuses.forEach((ts, i) => {
        const lapAtEvent = ts.time / avgLapTimeSec;
        if (lapAtEvent <= streamProgress) {
          allEvents.push({
            id: `track-${ts.status}-${i}`,
            lap: Math.round(lapAtEvent),
            driver: "",
            type: "safety_car",
            message: trackStatusLabel(ts.status) + (ts.end_time ? ` (${formatTime((ts.end_time - ts.time))})` : ""),
            time: formatTime(ts.time),
            category: "race",
            isNew: ts.status === "4" || ts.status === "5",
            lapTime: lapAtEvent,
          });
        }
      });
    }

    // Race control events
    if (raceControlEvents.length > 0) {
      const avgLapTimeSec = 85;
      raceControlEvents.forEach((e, i) => {
        const lapAtEvent = e.lap;
        if (lapAtEvent <= streamProgress) {
          allEvents.push({
            id: `rc-${e.time}-${i}`,
            lap: lapAtEvent,
            driver: "",
            type: "race_control",
            message: e.message || e.category || "",
            time: formatTime(e.time),
            category: "race",
            isNew: false,
            lapTime: lapAtEvent,
          });
        }
      });
    }

    return allEvents
      .sort((a, b) => a.lapTime - b.lapTime)
      .slice(0, 20);
  }, [pitStops, stints, streamProgress, telemetry.track_statuses, raceControlEvents, liveEvents]);

  if (!streamProgress || events.length === 0) {
    return (
      <div className="live-event-feed">
        <h4>Live Event Feed</h4>
        <p className="no-events">No events yet — waiting for race start</p>
      </div>
    );
  }

  return (
    <div className="live-event-feed">
      <h4>Live Event Feed</h4>
      <div className="events-feed-list">
        {events.map((event) => (
          <div
            key={event.id}
            className={`feed-event ${event.isNew ? "new" : ""} ${event.category}`}
          >
            <span className="feed-event-lap">L{event.lap}</span>
            <span className="feed-event-driver">{event.driver || ""}</span>
            <span className="feed-event-message">{event.message}</span>
            <span className="feed-event-time">{event.time}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
