import type { ConstructorStrategy } from "../types/strategy";

export interface ConstructorComparisonProps {
  data: ConstructorStrategy[];
}

function formatLapTime(ms: number): string {
  return `${(ms / 1000).toFixed(3)}s`;
}

export default function ConstructorComparison({ data }: ConstructorComparisonProps) {
  if (!data || data.length === 0) {
    return (
      <div className="constructor-comparison">
        <h4>Constructor Strategy</h4>
        <p className="no-constructor-data">No constructor data available</p>
      </div>
    );
  }

  return (
    <div className="constructor-comparison">
      <h4>Constructor Strategy</h4>
      <table className="constructor-table">
        <thead>
          <tr>
            <th>Team</th>
            <th>Avg Time</th>
            <th>Laps</th>
            <th>Stints</th>
            <th>Pit Stops</th>
          </tr>
        </thead>
        <tbody>
          {data.map((team) => (
            <tr key={team.teamName}>
              <td>
                <span
                  className="team-indicator"
                  style={{ backgroundColor: team.teamColor }}
                />
                {team.teamName}
              </td>
              <td>{formatLapTime(team.avgLapTimeMs)}</td>
              <td>{team.totalValidLaps}</td>
              <td>{team.stintCount}</td>
              <td>{team.pitStopCount}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
