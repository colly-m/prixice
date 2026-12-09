import type { TrackStatusRecord } from "../../services/api";

export interface SafetyCarTimelineProps {
  trackStatuses: TrackStatusRecord[];
  totalLaps: number;
}

interface ProcessedStatus {
  lap: number;
  time: number;
  status: string;
  label: string;
  end_time: number | null;
  duration: number;
  color: string;
}

const STATUS_LABELS: Record<string, string> = {
  "1": "Green Flag",
  "2": "Yellow Flag",
  "3": "Red Flag",
  "4": "Safety Car",
  "5": "VSC",
  "6": "Start",
  "7": "VSC End",
  "8": "SC End",
};

const STATUS_COLORS: Record<string, string> = {
  "1": "#00ff88",
  "2": "#FDD900",
  "3": "#ff1801",
  "4": "#ff9e00",
  "5": "#00ff88",
  "6": "#00ff88",
  "7": "#00ff88",
  "8": "#ff9e00",
};

function formatTime(seconds: number): string {
  if (seconds < 60) {
    return `${seconds.toFixed(1)}s`;
  }
  const mins = Math.floor(seconds / 60);
  const secs = seconds - mins * 60;
  return `${mins}:${secs.toFixed(1)}s`;
}

export default function SafetyCarTimeline({ trackStatuses, totalLaps }: SafetyCarTimelineProps) {
  const events = (trackStatuses || [])
    .filter((ts) => ["4", "5", "3", "2"].includes(ts.status))
    .map((ts): ProcessedStatus => {
      const duration = ts.end_time != null ? ts.end_time - ts.time : 0;
      const lap = totalLaps > 0
        ? Math.max(1, Math.min(totalLaps, Math.round((ts.time / 12) * totalLaps / 100)))
        : 0;
      return {
        lap,
        time: ts.time,
        status: ts.status,
        label: STATUS_LABELS[ts.status] || `Status ${ts.status}`,
        end_time: ts.end_time,
        duration,
        color: STATUS_COLORS[ts.status] || "#888",
      };
    })
    .sort((a, b) => a.time - b.time);

  if (events.length === 0) {
    return (
      <div className="safety-car-timeline">
        <h4>Race Events</h4>
        <p className="no-events">No safety car or VSC periods</p>
      </div>
    );
  }

  return (
    <div className="safety-car-timeline">
      <h4>Race Events</h4>
      <div className="events-timeline">
        {events.map((event, i) => (
          <div key={`${event.status}-${event.time}-${i}`} className="event-item">
            <div className="event-time">{formatTime(event.time)}</div>
            <div
              className="event-indicator"
              style={{ backgroundColor: event.color, color: event.color }}
            >
              ●
            </div>
            <div className="event-status" style={{ color: event.color }}>
              {event.label}
            </div>
            {event.duration > 0 && (
              <div className="event-duration">
                Duration: {formatTime(event.duration)}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
