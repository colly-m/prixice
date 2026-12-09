import type { PitStop } from "../types/strategy";
import type { LiveEvent } from "../../stores/strategyStore";

export interface PitStopTableProps {
  pitStops: PitStop[];
  streamProgress: number;
  totalLaps: number;
  liveEvents?: LiveEvent[];
}

function formatDuration(seconds: number): string {
  if (seconds < 60) {
    return `${seconds.toFixed(2)}s`;
  }
  const mins = Math.floor(seconds / 60);
  const secs = seconds - mins * 60;
  return `${mins}:${secs.toFixed(2)}s`;
}

export default function PitStopTable({ pitStops, streamProgress, totalLaps, liveEvents }: PitStopTableProps) {
  // Build live pit stops from liveEvents
  const livePitStops = liveEvents
    ? liveEvents
        .filter((e) => e.type === 'pit_stop')
        .map((e) => ({
          lap: e.lap,
          driver: e.driver,
          fromCompound: "—",
          toCompound: "—",
          fromTyreLife: 0,
          toTyreLife: 0,
          pitDeltaSeconds: 0,
          timeLostSeconds: 0,
          pitInLap: null,
          pitOutLap: e.lap,
        }))
    : [];

  // Merge pre-computed pit stops with live ones (dedupe by driver+lap)
  const allStops = [...pitStops, ...livePitStops].filter(
    (ps, i, arr) => i === arr.findIndex((s) => s.driver + s.lap === ps.driver + ps.lap)
  );

  const visibleStops =
    streamProgress > 0
      ? allStops.filter((ps) => ps.lap <= streamProgress)
      : allStops;

  return (
    <div className="pit-stop-table-container">
      <h4>Pit Stops</h4>
      {visibleStops.length === 0 ? (
        <p className="no-pit-stops">No pit stops recorded yet</p>
      ) : (
        <table className="pit-stop-table">
          <thead>
            <tr>
              <th>Lap</th>
              <th>Driver</th>
              <th>Tire Change</th>
              <th>Delta</th>
              <th>Time Lost</th>
            </tr>
          </thead>
          <tbody>
            {visibleStops.map((ps, i) => {
              const isFuture = streamProgress > 0 && ps.lap > streamProgress;
              return (
                <tr
                  key={`${ps.driver}-${ps.lap}-${i}`}
                  className={isFuture ? "future" : ""}
                >
                  <td>{ps.lap}</td>
                  <td>{ps.driver}</td>
                  <td>
                    <span style={{ color: "#ff1801" }}>{ps.fromCompound}</span>
                    {" \u2192 "}
                    <span style={{ color: "#00ff88" }}>{ps.toCompound}</span>
                  </td>
                  <td>{formatDuration(ps.pitDeltaSeconds)}</td>
                  <td>{ps.timeLostSeconds.toFixed(2)}s</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}
