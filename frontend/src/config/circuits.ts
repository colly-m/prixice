export interface Circuit {
  raceId: string;
  name: string;
  location: string;
  circuit: string;
  countryCode: string;
  totalLaps: number;
  round: number;
}

export interface ScheduleRecord {
  season: number;
  round: number;
  raceName: string;
  raceDate: string;
  raceTime?: string;
  circuitId: string;
  circuitName: string;
  locality: string;
  country: string;
}

// Maps Ergast circuitId → backend RACE_ID_MAP key (used in raceId format)
const CIRCUIT_ID_TO_RACE_KEY: Record<string, string> = {
  bahrain: "bahrain",
  jeddah: "saudi-arabia",
  albert_park: "australia",
  suzuka: "japan",
  shanghai: "china",
  miami: "miami",
  imola: "imola",
  monaco: "monaco",
  villeneuve: "canada",
  catalunya: "spain",
  red_bull_ring: "austria",
  silverstone: "uk",
  hungaroring: "hungary",
  spa: "belgium",
  zandvoort: "netherlands",
  monza: "italy",
  baku: "azerbaijan",
  marina_bay: "singapore",
  americas: "usa",
  rodriguez: "mexico",
  interlagos: "brazil",
  vegas: "las-vegas",
  losail: "qatar",
  yas_marina: "abu-dhabi",
};

// Known 2024 season lap counts by backend race key
const LAP_COUNTS_2024: Record<string, number> = {
  bahrain: 57,
  "saudi-arabia": 50,
  australia: 58,
  japan: 53,
  china: 56,
  miami: 57,
  imola: 62,
  monaco: 78,
  spain: 66,
  canada: 70,
  austria: 71,
  uk: 78,
  hungary: 70,
  belgium: 44,
  netherlands: 72,
  italy: 53,
  azerbaijan: 51,
  singapore: 62,
  usa: 50,
  mexico: 61,
  brazil: 52,
  "las-vegas": 62,
  qatar: 56,
  "abu-dhabi": 55,
};

function getRaceKey(circuitId: string): string {
  return CIRCUIT_ID_TO_RACE_KEY[circuitId] || circuitId;
}

function getLapCount(circuitId: string, season: number): number {
  const raceKey = getRaceKey(circuitId);
  if (season === 2024 && raceKey in LAP_COUNTS_2024) {
    return LAP_COUNTS_2024[raceKey];
  }
  return 0;
}

export function mapScheduleToCircuit(record: ScheduleRecord): Partial<Circuit> {
  const raceKey = getRaceKey(record.circuitId);
  return {
    raceId: `${raceKey}-${record.season}`,
    name: record.raceName,
    location: record.locality,
    circuit: record.circuitName,
    countryCode: record.country.substring(0, 2).toLowerCase(),
    totalLaps: getLapCount(record.circuitId, record.season),
    round: record.round,
  };
}

export const DEFAULT_YEAR = new Date().getFullYear();
export const AVAILABLE_YEARS = [2020, 2021, 2022, 2023, 2024, 2025, 2026];
