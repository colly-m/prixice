import { useState, useEffect, useRef, useCallback } from "react";
import { useStacksAccount, useBuy, useSell, useClaim } from "../hooks/useDeltaMarket";
import LapTimeChart from "./LapTimeChart";
import { api, RaceData, RaceTelemetryData } from "../services/api";
import { DataProcessor } from "../services/dataProcessor";
import type { ProcessedData } from "../services/dataProcessor";
import { lmsrProbabilities, estimateBuyShares } from "../services/lmsr";
import { useStrategyStore } from "../stores/strategyStore";
import { useLiveTelemetry } from "../hooks/useLiveTelemetry";
import { useShallow } from "zustand/shallow";

interface DeltaMarket {
  id: number;
  raceId: string;
  referenceLap: number;
  targetLap: number;
  fasterQuantity: bigint;
  slowerQuantity: bigint;
  open: boolean;
  resolved: boolean;
  lastUpdated: number;
}

interface DeltaGridProps {
  raceId: string;
  totalLaps?: number;
  factoryContractAddress?: string;
}

export function DeltaGrid({ raceId, totalLaps: initialTotalLaps = 78 }: DeltaGridProps) {
  const { isConnected } = useStacksAccount();
  const [markets, setMarkets] = useState<DeltaMarket[]>([]);
  const [selectedMarketId, setSelectedMarketId] = useState<number | null>(null);
  const [selectedOutcome, setSelectedOutcome] = useState<'faster' | 'slower' | null>(null);
  const [tradeAmount, setTradeAmount] = useState<string>("");
  const [viewMode, setViewMode] = useState<"grid" | "chart">("grid");
  const [simMode, setSimMode] = useState<boolean>(false);
  const [processedData, setProcessedData] = useState<ProcessedData | null>(null);
  const [totalLaps, setTotalLaps] = useState<number>(initialTotalLaps || 78);
  const [zoomWindow, setZoomWindow] = useState<number>(10);
  const [telemetry, setTelemetry] = useState<RaceTelemetryData | null>(null);

  const streamIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const {
    streamProgress,
    setStreamProgress,
    setSelectedLap,
  } = useStrategyStore(
    useShallow((s) => ({
      streamProgress: s.streamProgress,
      setStreamProgress: s.setStreamProgress,
      setSelectedLap: s.setSelectedLap,
    }))
  );

  // Shared WebSocket — when active, frames flow into liveTelemetry/liveEvents
  // in the store, which the SidePanel consumes for real-time animations
  const { isReceiving } = useLiveTelemetry(
    raceId,
    viewMode === "chart" && simMode
  );

  const { buy, isPending: isBuying } = useBuy();
  const { isPending: isSelling } = useSell();
  const { claim, isPending: isClaiming } = useClaim();

  const marketCount = totalLaps - 1;
  const marketAddresses = useRef<string[]>(Array(marketCount).fill('0x'));
  if (marketAddresses.current.length !== marketCount) {
    marketAddresses.current = Array(marketCount).fill('0x');
  }

  // Sync selected market reference lap to the shared strategy store
  useEffect(() => {
    if (selectedMarketId !== null) {
      const market = markets.find((m) => m.id === selectedMarketId);
      if (market) {
        setSelectedLap(market.referenceLap);
      }
    }
  }, [selectedMarketId, markets, setSelectedLap]);

  // Fetch telemetry on mount to get actual total_laps from the API
  useEffect(() => {
    let cancelled = false;

    async function fetchTelemetry() {
      try {
        const data = await api.getRaceTelemetry(raceId);
        if (!cancelled) {
          setTelemetry(data);
          if (data.total_laps > 0) {
            setTotalLaps(data.total_laps);
          }
        }
      } catch (err) {
        console.error("Failed to fetch telemetry:", err);
      }
    }

    fetchTelemetry();
    return () => { cancelled = true; };
  }, [raceId]);

  useEffect(() => {
    const newMarkets: DeltaMarket[] = [];
    for (let i = 1; i <= marketCount; i++) {
      newMarkets.push({
        id: i,
        raceId,
        referenceLap: i,
        targetLap: i + 1,
        fasterQuantity: 0n,
        slowerQuantity: 0n,
        open: true,
        resolved: false,
        lastUpdated: Date.now(),
      });
    }
    setMarkets(newMarkets);
  }, [raceId, marketCount]);

  // Track isReceiving & streamProgress via refs for use inside interval callback
  const isReceivingRef = useRef(false);
  isReceivingRef.current = isReceiving;
  const streamProgressRef = useRef(0);
  streamProgressRef.current = streamProgress;

  useEffect(() => {
    if (streamIntervalRef.current) {
      clearInterval(streamIntervalRef.current);
      streamIntervalRef.current = null;
    }

    if (viewMode !== "chart") {
      setProcessedData(null);
      setStreamProgress(0);
      return;
    }

    api.getRaceTelemetry(raceId).then((telemetryData) => {
      const raceData: RaceData = {
        race_id: telemetryData.race_id,
        circuit: telemetryData.circuit,
        year: telemetryData.year,
        round: telemetryData.round,
        laps: [],
        fastest_laps: telemetryData.fastest_laps.map((fl) => ({
          lap: fl.lap,
          driverId: fl.driver,
          time: fl.time_ms / 1000,
          timestamp: 0,
        })),
        results: telemetryData.results,
      };

      for (const [driver, laps] of Object.entries(telemetryData.driver_lap_times)) {
        for (const lap of laps) {
          raceData.laps.push({
            number: lap.lap,
            driverId: driver,
            position: lap.position || 0,
            time: lap.time_ms / 1000,
            timestamp: lap.pit_in || lap.pit_out || 0,
          });
        }
      }

      const driverCumTime: Record<string, number> = {};
      for (const lap of raceData.laps) {
        if (!driverCumTime[lap.driverId]) driverCumTime[lap.driverId] = 0;
        driverCumTime[lap.driverId] += lap.time;
        lap.timestamp = driverCumTime[lap.driverId];
      }

      const processed = DataProcessor.process(raceData);
      setProcessedData(processed);

      if (!simMode || processed.maxLap <= 1) {
        setStreamProgress(processed.maxLap);
        return;
      }

      const maxLap = processed.maxLap;

      setStreamProgress(1);

      // Build lap-by-lap durations for race-paced replay fallback
      const lapDurations: number[] = [];
      for (let i = 1; i <= maxLap; i++) {
        const lapTime = telemetryData.fastest_laps.find((f) => f.lap === i);
        lapDurations.push(((lapTime?.time_ms || 0) / 1000) || 80);
      }

      let nextLapTime = Date.now();

      streamIntervalRef.current = setInterval(() => {
        if (isReceivingRef.current) return; // WebSocket is driving live telemetry

        const now = Date.now();
        if (now >= nextLapTime) {
          const current = streamProgressRef.current;
          const nextLap = Math.min(current + 1, maxLap);
          setStreamProgress(nextLap);
          if (nextLap < maxLap) {
            const durationMs = lapDurations[Math.min(nextLap, lapDurations.length - 1)] * 1000;
            nextLapTime = Date.now() + durationMs;
          } else {
            if (streamIntervalRef.current) {
              clearInterval(streamIntervalRef.current);
              streamIntervalRef.current = null;
            }
          }
        }
      }, 200);
    })
    .catch((err) => {
      console.error("Failed to fetch lap times:", err);
      setProcessedData(null);
      setStreamProgress(0);
    });

    return () => {
      if (streamIntervalRef.current) {
        clearInterval(streamIntervalRef.current);
        streamIntervalRef.current = null;
      }
    };
  }, [raceId, viewMode, simMode, setStreamProgress]);

  const getCurrentLaps = () => {
    if (!processedData) return [];
    if (!simMode) return processedData.laps;
    return processedData.laps.filter((l) => l.number <= streamProgress);
  };

  const getCurrentFastestLaps = () => {
    if (!processedData) return [];
    if (!simMode) return processedData.fastest_laps;
    return processedData.fastest_laps.filter((f) => f.lap <= streamProgress);
  };

  // Compute reference time based on race completion percentage
  const getReferenceTime = useCallback((): number => {
    if (!processedData || processedData.maxLap === 0) return 0;
    const completion = streamProgress / processedData.maxLap;
    // Use fastest laps to compute total race duration as reference
    const totalDuration = processedData.fastest_laps.reduce(
      (sum, f) => sum + f.time, 0
    );
    return totalDuration * completion;
  }, [processedData, streamProgress]);

  // Compute zoom window bounds
  const getZoomBounds = useCallback((): { min: number; max: number } => {
    if (!processedData) return { min: 0, max: totalLaps };
    const halfWindow = Math.floor(zoomWindow / 2);
    const minLap = Math.max(1, streamProgress - halfWindow);
    const maxLap = Math.min(processedData.maxLap, streamProgress + halfWindow);
    return { min: minLap, max: maxLap };
  }, [processedData, streamProgress, zoomWindow, totalLaps]);

  const handleZoomChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setZoomWindow(Math.min(20, Math.max(3, parseInt(e.target.value, 10))));
  };

  const isMarketResolvedInSim = (market: DeltaMarket): boolean => {
    if (!simMode || !telemetry || !telemetry.fastest_laps) return market.resolved;
    const refLap = market.referenceLap;
    const targetLap = market.targetLap;
    const refTime = telemetry.fastest_laps.find((f) => f.lap === refLap)?.time_ms;
    const targetTime = telemetry.fastest_laps.find((f) => f.lap === targetLap)?.time_ms;
    if (refTime === undefined || targetTime === undefined) return market.resolved;
    return streamProgress >= targetLap;
  };

  const getMarketWinnerInSim = (market: DeltaMarket): 'faster' | 'slower' | null => {
    if (!telemetry || !telemetry.fastest_laps) return null;
    const refLap = market.referenceLap;
    const targetLap = market.targetLap;
    const refTime = telemetry.fastest_laps.find((f) => f.lap === refLap)?.time_ms;
    const targetTime = telemetry.fastest_laps.find((f) => f.lap === targetLap)?.time_ms;
    if (refTime === undefined || targetTime === undefined) return null;
    return targetTime < refTime ? 'faster' : 'slower';
  };

  const handleSelectMarket = (marketId: number) => {
    setSelectedMarketId(marketId);
    setSelectedOutcome(null);
    setTradeAmount("");
  };

  const handleTrade = async (marketId: number, outcome: 'faster' | 'slower') => {
    if (!isConnected || !tradeAmount) return;

    const outcomeId = outcome === 'faster' ? 0 : 1;

    try {
      const market = markets.find((m) => m.id === marketId);
      if (market && !market.resolved && market.open) {
        const probs = lmsrProbabilities(market.fasterQuantity, market.slowerQuantity);
        const pricePct = outcome === 'faster' ? probs.faster : probs.slower;
        const price18 = BigInt(Math.round(pricePct / 100 * 1e18));
        if (price18 > 0n) {
          const est = estimateBuyShares(outcomeId, tradeAmount, price18);
          if (est) {
            await buy(marketId, outcomeId, est.shares, est.maxCostUsdc);
          }
        }
      } else if (market?.resolved) {
        await claim(marketId);
      }
    } catch (error) {
      console.error('Trade failed:', error);
    }

    setTradeAmount("");
    setSelectedMarketId(null);
    setSelectedOutcome(null);
  };

  return (
    <div className="delta-grid">
      <h2>Delta Grid - {raceId}</h2>
      <p className="market-count">
        {marketCount} markets • {totalLaps} total laps
      </p>

      <div className="view-toggle">
        <button
          className={viewMode === "grid" ? "active" : ""}
          onClick={() => setViewMode("grid")}
        >
          Grid
        </button>
        <button
          className={viewMode === "chart" ? "active" : ""}
          onClick={() => setViewMode("chart")}
        >
          Lap Time Chart
        </button>
        {viewMode === "chart" && (
          <>
            <label className="sim-toggle">
              <input
                type="checkbox"
                checked={simMode}
                onChange={(e) => setSimMode(e.target.checked)}
              />
              Simulated Real-Time
            </label>
            {simMode && (
              <>
                <button
                  className="replay-btn"
                  onClick={() => {
                    if (streamIntervalRef.current) clearInterval(streamIntervalRef.current);
                    setStreamProgress(1);
                    setSimMode(true);
                  }}
                  disabled={!processedData || processedData.maxLap <= 1}
                >
                  Replay Race
                </button>
                <div className="zoom-control">
                  <label>
                    Zoom:
                    <input
                      type="range"
                      min={3}
                      max={20}
                      value={zoomWindow}
                      onChange={handleZoomChange}
                      disabled={!simMode}
                    />
                    <span className="zoom-value">{zoomWindow} laps</span>
                  </label>
                </div>
              </>
            )}
          </>
        )}
        {` `}
      </div>

      {viewMode === "chart" ? (
        <LapTimeChart
          laps={getCurrentLaps()}
          fastestLaps={getCurrentFastestLaps()}
          markets={markets}
          selectedMarketId={selectedMarketId}
          setSelectedMarketId={setSelectedMarketId}
          tradeAmount={tradeAmount}
          setTradeAmount={setTradeAmount}
          isConnected={isConnected}
          isBuying={isBuying}
          isSelling={isSelling}
          onTrade={handleTrade}
          streamProgress={streamProgress}
          maxLap={processedData?.maxLap || totalLaps}
          zoomWindow={zoomWindow}
          referenceTime={getReferenceTime()}
          zoomBounds={getZoomBounds()}
        />
      ) : (
        <div className="grid-container">
        {markets.map((market) => {
          const probs = lmsrProbabilities(market.fasterQuantity, market.slowerQuantity);
          const isSelected = selectedMarketId === market.id;
          const resolved = isMarketResolvedInSim(market);
          const winner = getMarketWinnerInSim(market);

          return (
            <div
              key={market.id}
              className={`market-card ${isSelected ? 'selected' : ''} ${resolved ? 'resolved' : ''}`}
              onClick={() => handleSelectMarket(market.id)}
            >
              <div className="lap-transition">
                <span className="reference-lap">Lap {market.referenceLap}</span>
                <span className="arrow">-&gt;</span>
                <span className="target-lap">Lap {market.targetLap}</span>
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

              {simMode && !resolved && streamProgress < market.referenceLap && (
                <div className="pending-badge">
                  Pending (resolving at Lap {market.referenceLap + 1})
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
                          disabled={market.open === false || isBuying || isSelling}
                        >
                          {isBuying ? 'Processing...' : 'Buy FASTER'}
                        </button>
                        <button
                          onClick={() => setSelectedOutcome('slower')}
                          className={selectedOutcome === 'slower' ? 'active' : ''}
                          disabled={market.open === false || isBuying || isSelling}
                        >
                          {isBuying ? 'Processing...' : 'Buy SLOWER'}
                        </button>
                      </div>
                    </>
                  )}

                  {tradeAmount && !resolved && (
                    <button
                      onClick={() => handleTrade(market.id, selectedOutcome!)}
                      disabled={isBuying || isSelling}
                      className="confirm-trade"
                    >
                      {isBuying || isSelling ? 'Processing...' : 'Confirm'}
                    </button>
                  )}

                  {resolved && (
                    <button
                      onClick={() => handleTrade(market.id, selectedOutcome || 'faster')}
                      disabled={isClaiming}
                      className="claim-button"
                    >
                      {isClaiming ? 'Claiming...' : 'Claim Winnings'}
                    </button>
                  )}
                </div>
              )}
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
    </div>
  );
}

export default DeltaGrid;
