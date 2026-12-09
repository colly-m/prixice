import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from "recharts";
import { lmsrProbabilities } from "../services/lmsr";

interface MarketProbability {
  transition: string;
  refLap: number;
  fasterPct: number;
  slowerPct: number;
}

interface DeltaChartProps {
  marketData: Array<{
    id: number;
    referenceLap: number;
    targetLap: number;
    fasterQuantity: bigint;
    slowerQuantity: bigint;
    open: boolean;
    resolved: boolean;
  }>;
}

function calculateProbabilities(faster: bigint, slower: bigint): { faster: number; slower: number } {
  return lmsrProbabilities(faster, slower);
}

export default function DeltaChart({ marketData }: DeltaChartProps) {
  const chartData: MarketProbability[] = marketData.map((market) => {
    const { faster, slower } = calculateProbabilities(
      market.fasterQuantity,
      market.slowerQuantity
    );
    return {
      transition: `${market.referenceLap}\u2192${market.targetLap}`,
      refLap: market.referenceLap,
      fasterPct: parseFloat(faster.toFixed(1)),
      slowerPct: parseFloat(slower.toFixed(1)),
    };
  });

  const CustomTooltip = ({ active, payload, label }: any) => {
    if (active && payload && payload.length) {
      return (
        <div className="chart-tooltip">
          <div className="chart-tooltip-label">Lap {label}</div>
          <div className="chart-tooltip-item faster">FASTER: {payload[0]?.value}%</div>
          <div className="chart-tooltip-item slower">SLOWER: {payload[1]?.value}%</div>
        </div>
      );
    }
    return null;
  };

  return (
    <div className="chart-container">
      <h3>Delta Market Probabilities</h3>
      <ResponsiveContainer width="100%" height={320}>
        <LineChart data={chartData} margin={{ top: 20, right: 30, left: 0, bottom: 20 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#333" />
          <XAxis
            dataKey="refLap"
            tick={{ fill: "#888", fontSize: 12 }}
            tickLine={{ stroke: "#333" }}
            axisLine={{ stroke: "#333" }}
            label={{
              value: "Lap Transition",
              position: "bottom",
              offset: -10,
              fill: "#888",
              fontSize: 12,
            }}
          />
          <YAxis
            domain={[0, 100]}
            tick={{ fill: "#888", fontSize: 12 }}
            tickLine={{ stroke: "#333" }}
            axisLine={{ stroke: "#333" }}
            label={{
              value: "Probability %",
              angle: -90,
              position: "insideLeft",
              offset: 10,
              fill: "#888",
              fontSize: 12,
            }}
          />
          <Tooltip content={<CustomTooltip />} />
          <Legend
            verticalAlign="top"
            height={36}
            iconSize={10}
            wrapperStyle={{ color: "#888", fontSize: 13 }}
          />
          <Line
            type="monotone"
            dataKey="fasterPct"
            name="FASTER"
            stroke="#00ff88"
            strokeWidth={2}
            dot={{ r: 3, strokeWidth: 1 }}
            activeDot={{ r: 5, strokeWidth: 1 }}
            isAnimationActive={true}
          />
          <Line
            type="monotone"
            dataKey="slowerPct"
            name="SLOWER"
            stroke="#ff6b6b"
            strokeWidth={2}
            dot={{ r: 3, strokeWidth: 1 }}
            activeDot={{ r: 5, strokeWidth: 1 }}
            isAnimationActive={true}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
