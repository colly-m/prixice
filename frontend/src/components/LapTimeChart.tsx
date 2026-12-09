import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend, ReferenceArea } from "recharts";
import { ProcessedLapTime, ProcessedFastestLap } from "../services/dataProcessor";
import { lmsrProbabilities } from "../services/lmsr";

interface MarketData {
  id: number;
  referenceLap: number;
  fasterQuantity: bigint;
  slowerQuantity: bigint;
  resolved: boolean;
  open: boolean;
}

interface LapTimeChartProps {
  laps: ProcessedLapTime[];
  fastestLaps: ProcessedFastestLap[];
  markets: MarketData[];
  selectedMarketId: number | null;
  setSelectedMarketId: (id: number | null) => void;
  tradeAmount: string;
  setTradeAmount: (val: string) => void;
  isConnected: boolean;
  isBuying: boolean;
  isSelling: boolean;
  onTrade: (marketId: number, outcome: "faster" | "slower") => void;
  streamProgress?: number;
  maxLap?: number;
  zoomWindow?: number;
  referenceTime?: number;
  zoomBounds?: { min: number; max: number };
}

const DRIVER_COLORS: Record<string, string> = {
  max_verstappen: "#3b82f6",
  norris: "#8b5cf6",
  leclerc: "#ef4444",
  hamilton: "#10b981",
  perez: "#f59e0b",
  sainz: "#06b6d4",
  russell: "#84cc16",
  alonso: "#f97316",
};

const DEFAULT_COLOR = "#6b7280";

function parseLapTimeToSeconds(timeVal: string | number): number | null {
  if (timeVal === null || timeVal === undefined || timeVal === "") return null;
  if (typeof timeVal === "number") return isNaN(timeVal) ? null : timeVal;
  const parts = timeVal.split(":");
  if (parts.length === 2) {
    const [mins, secs] = parts;
    const val = parseFloat(mins) * 60 + parseFloat(secs);
    return isNaN(val) ? null : val;
  }
  const val = parseFloat(timeVal);
  return isNaN(val) ? null : val;
}

function getDriverColor(driverId: string): string {
  return DRIVER_COLORS[driverId] || DEFAULT_COLOR;
}

function groupByDriver(laps: ProcessedLapTime[]) {
  const grouped: Record<string, { lap: number; time: number; displayTime: string; timestamp: number }[]> = {};
  for (const lap of laps) {
    const time = parseLapTimeToSeconds(lap.time);
    if (time !== null) {
      const key = lap.driverId || "unknown";
      if (!grouped[key]) grouped[key] = [];
      grouped[key].push({
        lap: lap.number,
        time,
        displayTime: formatLapTime(time),
        timestamp: lap.timestamp,
      });
    }
  }
  for (const key of Object.keys(grouped)) {
    grouped[key].sort((a, b) => a.lap - b.lap);
  }
  return grouped;
}

function formatLapTime(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds - mins * 60;
  if (mins > 0) {
    return `${mins}:${secs.toFixed(3).padStart(6, "0")}`;
  }
  return `${secs.toFixed(3)}s`;
}

function formatElapsed(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds - mins * 60;
  return `${mins}:${secs.toFixed(3).padStart(6, "0")}`;
}

function calculateProbabilities(qFaster: bigint, qSlower: bigint): { faster: number; slower: number } {
  return lmsrProbabilities(qFaster, qSlower);
}

export default function LapTimeChart({
  laps,
  fastestLaps = [],
  markets,
  selectedMarketId,
  setSelectedMarketId,
  tradeAmount,
  setTradeAmount,
  isConnected,
  isBuying,
  isSelling,
  onTrade,
  streamProgress = 0,
  maxLap = 0,
  zoomWindow = 10,
  referenceTime = 0,
  zoomBounds = { min: 0, max: maxLap || 10 },
}: LapTimeChartProps) {
  const grouped = groupByDriver(laps);
  const driverIds = Object.keys(grouped);
  const sortedFastestLaps = [...fastestLaps].sort((a, b) => a.lap - b.lap);
  const isStreaming = streamProgress !== undefined && streamProgress < (maxLap || 0);
  const progressLabel = isStreaming
    ? `Streaming... Lap ${streamProgress}/${maxLap} | Reference time: ${formatElapsed(referenceTime)}`
    : "";

  // Compute X-axis domain based on zoom window centered on stream progress
  const xAxisDomain: [number, number] | [number, "dataMax"] = isStreaming
    ? [Math.max(0, zoomBounds.min - 0.5), Math.min(maxLap || 0, zoomBounds.max + 0.5)]
    : [0, maxLap > 0 ? maxLap + 0.5 : "dataMax"];

  if (laps.length === 0) {
    return (
      <div className="lap-chart-container">
        <h3>Lap Times - Compare & Predict</h3>
        {progressLabel && <div className="stream-progress">{progressLabel}</div>}
        <p className="no-data">No lap time data available for this race yet</p>
      </div>
    );
  }

  return (
    <div className="lap-chart-container">
      <h3>Lap Times - Compare & Predict</h3>
      {progressLabel && <div className="stream-progress">{progressLabel}</div>}

       <div className="lap-time-line-chart" style={{ transition: 'all 0.4s ease-in-out' }}>
         <ResponsiveContainer width="100%" height={320}>
           <LineChart margin={{ top: 16, right: 30, left: 20, bottom: 24 }}>
             <CartesianGrid strokeDasharray="3 3" stroke="#333" opacity={0.3} />
             <XAxis
               dataKey="lap"
               type="number"
               domain={xAxisDomain}
               scale="linear"
               tick={{ fill: "#888", fontSize: 11 }}
               tickLine={{ stroke: "#444" }}
               axisLine={{ stroke: "#444" }}
               label={{
                 value: "Lap Number",
                 position: "bottom",
                 offset: -12,
                 fill: "#888",
                 fontSize: 12,
               }}
             />
              <YAxis
                domain={["dataMin - 0.5", "dataMax + 0.5"]}
                tick={{ fill: "#888", fontSize: 11 }}
               tickLine={{ stroke: "#444" }}
               axisLine={{ stroke: "#444" }}
               label={{
                 value: "Lap Time (s)",
                 angle: -90,
                 position: "insideLeft",
                 offset: 10,
                 fill: "#888",
                 fontSize: 12,
               }}
               tickFormatter={(v) => v.toFixed(1)}
             />
              <Tooltip
              content={({ active, payload }) => {
                if (active && payload && payload.length > 0) {
                  const entry = payload[0]!;
                  return (
                    <div className="chart-tooltip">
                      <div className="chart-tooltip-label">Lap {entry.payload?.lap}</div>
                      <div style={{ color: entry.color, fontWeight: 600 }}>
                        {(entry.value as number).toFixed(3)}s
                      </div>
                      {entry.payload.driverId && (
                        <div className="chart-tooltip-item" style={{ color: "#888", fontSize: 11 }}>
                          {entry.payload.driverId.replace("_", " ")}
                        </div>
                      )}
                      {entry.payload.displayTimestamp && (
                        <div className="chart-tooltip-item" style={{ color: "#aaa", fontSize: 10 }}>
                          Elapsed: {entry.payload.displayTimestamp}
                        </div>
                      )}
                      {entry.payload.displayTime && (
                        <div className="chart-tooltip-item" style={{ color: "#888", fontSize: 12 }}>
                          {entry.payload.displayTime}
                        </div>
                      )}
                    </div>
                  );
                }
                return null;
              }}
            />
            <Legend
              verticalAlign="top"
              height={36}
              iconSize={10}
              wrapperStyle={{ color: "#888", fontSize: 12 }}
            />
            {sortedFastestLaps && sortedFastestLaps.length > 0 && (
              <Line
                data={sortedFastestLaps.map((f) => ({ lap: f.lap, time: f.time, driverId: f.driverId, displayTimestamp: formatElapsed(f.timestamp) }))}
                type="monotone"
                dataKey="time"
                name="Fastest Lap (fastest driver per lap)"
                stroke="#ff9e00"
                strokeWidth={3}
                dot={{ r: 4, strokeWidth: 1, fill: "#ff9e00" }}
                activeDot={{ r: 6, strokeWidth: 1, fill: "#ff9e00" }}
                isAnimationActive={true}
                animationDuration={800}
                animationEasing="ease-in-out"
                animationBegin={0}
                animateNewValues={true}
              />
            )}
            {driverIds.map((driverId) => {
              const data = grouped[driverId];
              return (
                <Line
                  key={driverId}
                  data={data}
                  type="monotone"
                  dataKey="time"
                  name={driverId.replace("_", " ").toUpperCase()}
                  stroke={getDriverColor(driverId)}
                  strokeWidth={1.5}
                  opacity={0.4}
                  dot={false}
                  isAnimationActive={true}
                  animationDuration={800}
                  animationEasing="ease-in-out"
                  animationBegin={0}
                  animateNewValues={true}
                />
              );
            })}
            {isStreaming && streamProgress > 0 && streamProgress <= maxLap && (
              <ReferenceArea
                x1={streamProgress - 0.5}
                x2={streamProgress + 0.5}
                yAxisId="zero"
                fill="#ff9e00"
                fillOpacity={0.15}
              />
            )}
          </LineChart>
        </ResponsiveContainer>
      </div>

      <div className="prediction-section">
        <h4>Delta Predictions (Lap N → N+1)</h4>
        <p className="prediction-hint">Predict whether the next lap will be FASTER or SLOWER than the reference lap</p>

        <div className="prediction-grid">
          {markets
            .filter((market) => {
              if (!isStreaming) return true;
              // Only show markets within the zoom window during streaming
              return market.referenceLap >= zoomBounds.min && market.referenceLap <= zoomBounds.max;
            })
            .map((market) => {
            const probs = calculateProbabilities(market.fasterQuantity, market.slowerQuantity);
            const isSelected = selectedMarketId === market.id;
            const isResolved = market.resolved;
            const refLap = market.referenceLap;
            const targetLap = market.referenceLap + 1;

            const refLapData = findLapTime(laps, refLap);
            const targetLapData = findLapTime(laps, targetLap);

            return (
              <div
                key={market.id}
                className={`prediction-card ${isSelected ? "selected" : ""} ${isResolved ? "resolved" : ""}`}
              >
                <div className="prediction-header">
                  <span className="lap-pair">Lap {refLap} → {targetLap}</span>
                  {refLapData && targetLapData && (
                    <span className="lap-times-comparison">
                      {refLapData.displayTime} → {targetLapData.displayTime}
                    </span>
                  )}
                </div>

                {!isResolved && (
                  <>
                    <div className="prediction-probs">
                      <span className="faster-prob">{probs.faster.toFixed(1)}%</span>
                      <span className="slower-prob">{probs.slower.toFixed(1)}%</span>
                    </div>

                    {isSelected ? (
                      <div className="trade-controls">
                        <input
                          type="text"
                          value={tradeAmount}
                          onChange={(e) => setTradeAmount(e.target.value)}
                          placeholder="Amount (USDC)"
                          className="trade-input"
                          disabled={isBuying || isSelling}
                        />
                        <div className="trade-buttons">
                          <button
                            className="btn-fast"
                            onClick={() => onTrade(market.id, "faster")}
                            disabled={!isConnected || isBuying || isSelling || tradeAmount === ""}
                          >
                            {isBuying ? "Buying..." : `Buy FASTER (${probs.faster.toFixed(0)}%)`}
                          </button>
                          <button
                            className="btn-slow"
                            onClick={() => onTrade(market.id, "slower")}
                            disabled={!isConnected || isBuying || isSelling || tradeAmount === ""}
                          >
                            {isBuying ? "Buying..." : `Buy SLOWER (${probs.slower.toFixed(0)}%)`}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        className="select-prediction-btn"
                        onClick={() => setSelectedMarketId(market.id)}
                        disabled={!isConnected}
                      >
                        Select to Predict
                      </button>
                    )}
                  </>
                )}

                {isResolved && (
                  <div className="resolved-badge">
                    {probs.faster > 50 ? "FASTER" : "SLOWER"} won
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function findLapTime(laps: ProcessedLapTime[], lapNum: number) {
  const lap = laps.find((l) => l.number === lapNum);
  if (!lap) return null;
  const time = parseLapTimeToSeconds(lap.time);
  if (time === null) return null;
  return {
    time,
    displayTime: formatLapTime(time),
  };
}
