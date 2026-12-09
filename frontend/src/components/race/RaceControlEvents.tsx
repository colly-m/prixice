import type { RaceControlEvent } from "../types/strategy";
import type { LiveEvent } from "../../stores/strategyStore";

export interface RaceControlEventsProps {
  events: RaceControlEvent[];
  liveEvents?: LiveEvent[];
  maxEvents?: number;
}

const IMPORTANT_CATEGORIES = ["TC", "LWB", "PL", "RS"];
const IMPORTANT_MESSAGES = [
  "safety car",
  "virtual safety car",
  "pit lane",
  "retired",
  "penalty",
  "disqualified",
];

function isImportantEvent(event: RaceControlEvent): boolean {
  const msg = event.message?.toLowerCase() || "";
  const cat = event.category?.toUpperCase() || "";
  return (
    IMPORTANT_CATEGORIES.includes(cat) ||
    IMPORTANT_MESSAGES.some((keyword) => msg.includes(keyword))
  );
}

function formatTime(seconds: number): string {
  if (seconds < 60) {
    return `${seconds.toFixed(1)}s`;
  }
  const mins = Math.floor(seconds / 60);
  const secs = seconds - mins * 60;
  return `${mins}:${secs.toFixed(1)}s`;
}

export default function RaceControlEvents({ events, liveEvents, maxEvents = 15 }: RaceControlEventsProps) {
  // Merge pre-computed events with live events
  const allEvents = [...events];
  if (liveEvents && liveEvents.length > 0) {
    const liveRcEvents = liveEvents.filter((e) => e.type === 'race_control' || e.type === 'track_status');
    const liveConverted = liveRcEvents.map((e): RaceControlEvent => ({
      time: e.timestamp / 1000,
      lap: e.lap,
      category: e.type,
      message: e.message,
      flag: '',
      scope: '',
      reason: '',
    }));
    // Dedupe by message + lap
    for (const le of liveConverted) {
      if (!allEvents.some((e) => e.message === le.message && e.lap === le.lap)) {
        allEvents.push(le);
      }
    }
  }

  if (!allEvents || allEvents.length === 0) {
    return (
      <div className="race-control-events">
        <h4>Race Control</h4>
        <p className="no-events">No race control messages</p>
      </div>
    );
  }

  const filtered = allEvents.filter(isImportantEvent).slice(0, maxEvents);

  if (filtered.length === 0) {
    return (
      <div className="race-control-events">
        <h4>Race Control</h4>
        <p className="no-events">No significant events</p>
      </div>
    );
  }

  return (
    <div className="race-control-events">
      <h4>Race Control</h4>
      <div className="events-list">
        {filtered.map((event, i) => (
          <div key={`${event.time}-${i}`} className="race-control-event">
            <span className="rc-time">{formatTime(event.time)}</span>
            <span
              className="rc-flag"
              style={{
                color:
                  event.flag === "Y"
                    ? "#FDD900"
                    : event.flag === "G"
                    ? "#00ff88"
                    : "#888",
              }}
            >
              {event.flag || "●"}
            </span>
            <span className="rc-message">{event.message}</span>
            {event.category && <span className="rc-category">[{event.category}]</span>}
          </div>
        ))}
      </div>
    </div>
  );
}
