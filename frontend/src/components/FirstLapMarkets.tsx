import { useState, useEffect, useCallback, useMemo } from "react";
import { useStacksAccount } from "../hooks/useDeltaMarket";
import { api, RaceTelemetryData, DriverInfo } from "../services/api";
import { lmsrProbabilities, estimateBuyShares } from "../services/lmsr";
import type { FirstLapMarket, FirstLapScenario } from "./types/firstLapMarkets";
import { FIRST_LAP_SCENARIOS, getScenarioById, SCENARIO_QUALIFYING, SCENARIO_FORMATION, SCENARIO_FIELD, SCENARIO_RIVAL } from "./types/firstLapMarkets";
import { contractAddresses, signAndSendTransaction } from "../config/stacks";
import { Cl, type ClarityValue } from "@stacks/transactions";
import { FirstLapComparison } from "./FirstLapComparison";
import type { LapComparisonData } from "./types/firstLapComparison";

interface FirstLapMarketsProps {
  raceId: string;
  drivers?: Array<{ driverHash: string; driverCode: string }>;
  factoryContractAddress?: string;
}

export function FirstLapMarkets({ raceId, drivers = [], factoryContractAddress }: FirstLapMarketsProps) {
  const { isConnected } = useStacksAccount();
  const [markets, setMarkets] = useState<FirstLapMarket[]>([]);
  const [selectedMarket, setSelectedMarket] = useState<{ driverCode: string; scenario: number } | null>(null);
  const [selectedOutcome, setSelectedOutcome] = useState<'faster' | 'slower' | null>(null);
  const [tradeAmount, setTradeAmount] = useState<string>("");
  const [telemetry, setTelemetry] = useState<RaceTelemetryData | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showComparison, setShowComparison] = useState(true);

  // Fetch telemetry to get driver data and lap times
  useEffect(() => {
    let cancelled = false;

    async function fetchTelemetry() {
      try {
        const data = await api.getRaceTelemetry(raceId);
        if (!cancelled) {
          setTelemetry(data);
        }
      } catch (err) {
        console.error("Failed to fetch telemetry:", err);
      }
    }

    fetchTelemetry();
    return () => { cancelled = true; };
  }, [raceId]);

  // Build markets from drivers and scenarios
  useEffect(() => {
    if (!drivers || drivers.length === 0) {
      // Try to extract drivers from telemetry
      if (telemetry && telemetry.driver_lap_times) {
        const extractedDrivers = Object.entries(telemetry.driver_lap_times).map(([code, laps]) => ({
          driverHash: code,
          driverCode: code
        }));
        buildMarkets(extractedDrivers);
      }
      return;
    }
    buildMarkets(drivers);
  }, [drivers, telemetry, raceId]);

  const buildMarkets = (driverList: Array<{ driverHash: string; driverCode: string }>) => {
    const newMarkets: FirstLapMarket[] = [];
    let marketId = 1;
    
    for (const driver of driverList) {
      for (const scenario of FIRST_LAP_SCENARIOS) {
        newMarkets.push({
          id: marketId++,
          raceId,
          driverHash: driver.driverHash,
          driverCode: driver.driverCode,
          scenario: scenario.id,
          fasterQuantity: 0n,
          slowerQuantity: 0n,
          open: true,
          resolved: false,
          lastUpdated: Date.now(),
        });
      }
    }
    setMarkets(newMarkets);
  };

  const getScenario = (scenarioId: number): FirstLapScenario | undefined => {
    return getScenarioById(scenarioId);
  };

  const isMarketResolved = (market: FirstLapMarket): boolean => {
    if (!telemetry) return market.resolved;
    
    const driverLaps = telemetry.driver_lap_times[market.driverCode];
    if (!driverLaps) return market.resolved;
    
    const lap1 = driverLaps.find(l => l.lap === 1);
    if (!lap1) return market.resolved;
    
    if (market.scenario === SCENARIO_QUALIFYING) {
      const qualiData = telemetry.qualifying_times?.[market.driverCode];
      if (!qualiData) return market.resolved;
    }
    
    return true;
  };

  const getMarketWinner = (market: FirstLapMarket): 'faster' | 'slower' | null => {
    if (!telemetry) return null;
    
    const scenario = getScenario(market.scenario);
    if (!scenario) return null;
    
    const driverLaps = telemetry.driver_lap_times[market.driverCode];
    if (!driverLaps) return null;
    
    const lap1 = driverLaps.find(l => l.lap === 1);
    if (!lap1) return null;
    
    const lap1Time = lap1.time_ms;
    
    switch (market.scenario) {
      case SCENARIO_QUALIFYING: {
        const qualiData = telemetry.qualifying_times?.[market.driverCode];
        if (!qualiData) return null;
        const qualiTime = qualiData.time_ms;
        return lap1Time < qualiTime ? 'faster' : 'slower';
      }
      case SCENARIO_FORMATION: {
        return null;
      }
      case SCENARIO_FIELD: {
        let totalTime = 0;
        let count = 0;
        for (const [_, laps] of Object.entries(telemetry.driver_lap_times)) {
          const l1 = laps.find(l => l.lap === 1 && l.valid);
          if (l1) {
            totalTime += l1.time_ms;
            count++;
          }
        }
        if (count === 0) return null;
        const fieldAvg = totalTime / count;
        return lap1Time < fieldAvg ? 'faster' : 'slower';
      }
      case SCENARIO_RIVAL: {
        return null;
      }
      default:
        return null;
    }
  };

  const handleMarketSelect = useCallback((driverCode: string, scenario: number) => {
    setSelectedMarket({ driverCode, scenario });
    setSelectedOutcome(null);
    setTradeAmount("");
  }, []);

  const handleTrade = async (driverCode: string, scenario: number, outcome: 'faster' | 'slower') => {
    if (!isConnected || !tradeAmount) return;

    const outcomeId = outcome === 'faster' ? 0 : 1;

    try {
      const market = markets.find((m) => m.driverCode === driverCode && m.scenario === scenario);
      if (market && !market.resolved && market.open) {
        const probs = lmsrProbabilities(market.fasterQuantity, market.slowerQuantity);
        const pricePct = outcome === 'faster' ? probs.faster : probs.slower;
        const price18 = BigInt(Math.round(pricePct / 100 * 1e18));
        if (price18 > 0n) {
          const est = estimateBuyShares(outcomeId, tradeAmount, price18);
          if (est) {
            await buyFirstLap(market.id, outcomeId, est.shares, est.maxCostUsdc);
          }
        }
      } else if (market?.resolved) {
        await claimFirstLap(market.id);
      }
    } catch (err) {
      console.error('Trade failed:', err);
      setError(err instanceof Error ? err.message : "Trade failed");
    }

    setTradeAmount("");
    setSelectedOutcome(null);
    setSelectedMarket(null);
  };

  const buyFirstLap = async (marketId: number, outcome: number, shares: bigint, maxCostUsdc: bigint) => {
    await signAndSendTransaction(
      contractAddresses.firstLapMarket,
      "first-lap-market",
      "buy",
      [Cl.uint(marketId), Cl.uint(outcome), Cl.uint(shares), Cl.uint(maxCostUsdc)]
    );
  };

  const claimFirstLap = async (marketId: number) => {
    await signAndSendTransaction(
      contractAddresses.firstLapMarket,
      "first-lap-market",
      "claim",
      [Cl.uint(marketId)]
    );
  };

  // Convert markets to driver list for comparison component
  const driverList = useMemo(() => {
    const seen = new Set<string>();
    const result: Array<{ driverHash: string; driverCode: string }> = [];
    for (const market of markets) {
      if (!seen.has(market.driverCode)) {
        seen.add(market.driverCode);
        result.push({ driverHash: market.driverHash, driverCode: market.driverCode });
      }
    }
    return result;
  }, [markets]);

  // Get driver info from telemetry
  const driverInfos = useMemo((): DriverInfo[] => {
    if (!telemetry?.drivers_info) return [];
    return telemetry.drivers_info;
  }, [telemetry]);

  return (
    <div className="first-lap-markets">
      <div className="markets-header">
        <h2>First Lap Markets - {raceId}</h2>
        <div className="header-actions">
          <button
            className={showComparison ? "active" : ""}
            onClick={() => setShowComparison(!showComparison)}
          >
            {showComparison ? "📊 Comparison View" : "📈 Market View"}
          </button>
        </div>
      </div>
      
      <p className="market-count">
        {markets.length} markets • {driverList.length} drivers • 4 scenarios
      </p>

      {showComparison && telemetry && (
        <FirstLapComparison
          raceId={raceId}
          telemetry={telemetry}
          drivers={driverList}
          onMarketSelect={handleMarketSelect}
          selectedMarket={selectedMarket}
        />
      )}

      {!showComparison && (
        <div className="market-view">
          {FIRST_LAP_SCENARIOS.map(scenario => {
            const scenarioMarkets = markets.filter(m => m.scenario === scenario.id);
            if (scenarioMarkets.length === 0) return null;

            return (
              <div key={scenario.id} className="scenario-group">
                <h3 className="scenario-title">
                  {scenario.name} ({scenario.shortName})
                  <span className="scenario-desc">{scenario.description}</span>
                </h3>
                
                <div className="grid-container">
                  {scenarioMarkets.map((market) => {
                    const probs = lmsrProbabilities(market.fasterQuantity, market.slowerQuantity);
                    const isSelected = selectedMarket?.driverCode === market.driverCode && selectedMarket?.scenario === market.scenario;
                    const resolved = isMarketResolved(market);
                    const winner = getMarketWinner(market);

                    return (
                      <div
                        key={market.id}
                        className={`market-card ${isSelected ? 'selected' : ''} ${resolved ? 'resolved' : ''}`}
                        onClick={() => handleMarketSelect(market.driverCode, market.scenario)}
                      >
                        <div className="market-header">
                          <span className="driver-code">{market.driverCode}</span>
                          <span className="scenario-badge">{getScenario(market.scenario)?.shortName}</span>
                        </div>

                        <div className="probabilities">
                          <div className="prob-row faster">
                            <span>FASTER</span>
                            <span className="prob">{probs.faster.toFixed(1)}%</span>
                          </div>
                          <div className="prob-row slower">
                            <span>SLOWER</span>
                            <span className="prob">{probs.slower.toFixed(1)}%</span>
                          </div>
                        </div>

                        {resolved && winner && (
                          <div className="resolved-badge">
                            Winner: {winner.toUpperCase()}
                          </div>
                        )}

                        {!resolved && (
                          <div className="pending-badge">
                            Resolves after Lap 1 data
                          </div>
                        )}

                        {isSelected && (
                          <div className="trade-panel">
                            {!resolved && (
                              <>
                                <div className="outcome-buttons">
                                  <button
                                    onClick={() => setSelectedOutcome('faster')}
                                    className={selectedOutcome === 'faster' ? 'active' : ''}
                                    disabled={market.open === false}
                                  >
                                    Buy FASTER
                                  </button>
                                  <button
                                    onClick={() => setSelectedOutcome('slower')}
                                    className={selectedOutcome === 'slower' ? 'active' : ''}
                                    disabled={market.open === false}
                                  >
                                    Buy SLOWER
                                  </button>
                                </div>
                              </>
                            )}

                            {tradeAmount && !resolved && (
                              <button
                                onClick={() => handleTrade(market.driverCode, market.scenario, selectedOutcome!)}
                                disabled={!selectedOutcome}
                                className="confirm-trade"
                              >
                                Confirm
                              </button>
                            )}

                            {resolved && (
                              <button
                                onClick={() => handleTrade(market.driverCode, market.scenario, selectedOutcome || 'faster')}
                                className="claim-button"
                              >
                                Claim Winnings
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {!isConnected && (
        <div className="wallet-prompt">
          <p>Connect wallet to view positions and trade</p>
        </div>
      )}

      {error && (
        <div className="error-message">
          {error}
        </div>
      )}
    </div>
  );
}

export default FirstLapMarkets;