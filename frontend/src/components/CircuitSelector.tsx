import { useState, useEffect } from "react";
import { Circuit, ScheduleRecord, mapScheduleToCircuit, AVAILABLE_YEARS } from "../config/circuits";
import { api } from "../services/api";

interface CircuitSelectorProps {
  selectedCircuit: Circuit | null;
  onSelect: (circuit: Circuit | null) => void;
}

export default function CircuitSelector({ selectedCircuit, onSelect }: CircuitSelectorProps) {
  const [selectedYear, setSelectedYear] = useState<number>(
    selectedCircuit ? parseInt(selectedCircuit.raceId.split("-").pop() || "2024", 10) : AVAILABLE_YEARS[0]
  );
  const [schedule, setSchedule] = useState<ScheduleRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    async function fetchSchedule() {
      setLoading(true);
      setError(null);
      try {
        const data = await api.getSchedule(selectedYear);
        setSchedule(data);
        const circuits = data.map(mapScheduleToCircuit);
        const current = circuits.find(
          (c) => selectedCircuit?.raceId === c.raceId
        );
        if (!current && circuits.length > 0) {
          onSelect({ ...circuits[0] } as Circuit);
        }
      } catch (err) {
        setError((err as Error).message);
        setSchedule([]);
      } finally {
        setLoading(false);
      }
    }
    fetchSchedule();
  }, [selectedYear]);

  const circuits = schedule.map(mapScheduleToCircuit);

  return (
    <div className="circuit-selector">
      <label htmlFor="season-select">Season: </label>
      <select
        id="season-select"
        value={selectedYear}
        onChange={(e) => {
          setSelectedYear(parseInt(e.target.value, 10));
          onSelect(null);
        }}
        className="season-select"
      >
        {AVAILABLE_YEARS.map((year) => (
          <option key={year} value={year}>
            {year}
          </option>
        ))}
      </select>

      <label htmlFor="circuit-select">Race: </label>
      <select
        id="circuit-select"
        value={selectedCircuit?.raceId || ""}
        onChange={(e) => {
          const circuit = circuits.find((c) => c.raceId === e.target.value);
          if (circuit) onSelect(circuit as Circuit);
        }}
        className="circuit-select"
        disabled={loading || circuits.length === 0}
      >
        <option value="" disabled>
          {loading ? "Loading..." : error ? `Error: ${error}` : "Select a race"}
        </option>
        {circuits.map((c) => (
          <option key={c.raceId} value={c.raceId}>
            {c.name}
          </option>
        ))}
      </select>
    </div>
  );
}
