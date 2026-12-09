export interface FirstLapScenario {
  id: 1 | 2 | 3 | 4;
  name: string;
  description: string;
  shortName: string;
}

export const FIRST_LAP_SCENARIOS: FirstLapScenario[] = [
  {
    id: 1,
    name: "Driver vs Qualifying Lap",
    description: "Is the driver's first race lap faster or slower than their qualifying lap?",
    shortName: "vs Quali"
  },
  {
    id: 2,
    name: "Driver vs Formation Benchmark",
    description: "Is their first timed lap faster or slower than a defined benchmark?",
    shortName: "vs Benchmark"
  },
  {
    id: 3,
    name: "Driver vs Field Average",
    description: "Is the driver's first lap faster or slower than the field's average first lap?",
    shortName: "vs Field"
  },
  {
    id: 4,
    name: "Driver vs Rival",
    description: "Is the driver's first lap faster or slower than a specified rival's first lap?",
    shortName: "vs Rival"
  }
];

export function getScenarioById(id: number): FirstLapScenario | undefined {
  return FIRST_LAP_SCENARIOS.find(s => s.id === id);
}

export interface FirstLapMarket {
  id: number;
  raceId: string;
  driverHash: string;
  driverCode: string;
  scenario: number; // 1=Qualifying, 2=Formation, 3=Field, 4=Rival
  fasterQuantity: bigint;
  slowerQuantity: bigint;
  open: boolean;
  resolved: boolean;
  lastUpdated: number;
}

export interface FirstLapRaceData {
  raceId: string;
  totalDrivers: number;
  marketIds: number[];
  b: bigint;
  feeBp: number;
  resolutionTime: number;
  resolver: string;
  finalized: boolean;
}

export interface DriverInfo {
  driverHash: string;
  driverCode: string;
}

export interface FirstLapMarketData {
  driverHash: string;
  driverCode: string;
  scenario: number;
  open: boolean;
  resolved: boolean;
  quantities: [bigint, bigint];
  fasterShares: bigint;
  slowerShares: bigint;
  winner: number;
  winnerPrice: bigint;
}

export interface FirstLapMarketPosition {
  faster: bigint;
  slower: bigint;
}

export const SCENARIO_QUALIFYING = 1;
export const SCENARIO_FORMATION = 2;
export const SCENARIO_FIELD = 3;
export const SCENARIO_RIVAL = 4;

export const OUTCOME_FAST = 0;
export const OUTCOME_SLOW = 1;