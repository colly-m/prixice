import { useState } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "./config";
import { Circuit } from "./config/circuits";
import WalletConnect from "./components/WalletConnect";
import { DeltaGrid } from "./components/DeltaGrid";
import { FirstLapMarkets } from "./components/FirstLapMarkets";
import CircuitSelector from "./components/CircuitSelector";
import SidePanel from "./components/SidePanel";
import DriverPanel from "./components/DriverPanel";
import "./App.css";

function App() {
  const [selectedCircuit, setSelectedCircuit] = useState<Circuit | null>(null);
  const [showLeftPanel, setShowLeftPanel] = useState(true);
  const [showRightPanel, setShowRightPanel] = useState(true);
  const [viewMode, setViewMode] = useState<"delta" | "firstlap">("delta");

  return (
    <QueryClientProvider client={queryClient}>
      <div className="app">
        <header>
          <h1>PRIXICE</h1>
          <p>Delta Races • First Lap • LMSR • Oracle Settlement</p>
          <WalletConnect />
        </header>
        <main>
          <CircuitSelector
            selectedCircuit={selectedCircuit}
            onSelect={setSelectedCircuit}
          />
          {selectedCircuit ? (
            <div className="main-layout">
              <div className="view-tabs">
                <button
                  className={viewMode === "delta" ? "active" : ""}
                  onClick={() => setViewMode("delta")}
                >
                  Delta Grid (Lap-to-Lap)
                </button>
                <button
                  className={viewMode === "firstlap" ? "active" : ""}
                  onClick={() => setViewMode("firstlap")}
                >
                  First Lap Markets
                </button>
              </div>
              <div className={`three-column-layout ${!showLeftPanel ? "left-hidden" : ""} ${!showRightPanel ? "right-hidden" : ""} ${!showLeftPanel && !showRightPanel ? "both-hidden" : ""}`}>
                <aside className={`left-panel ${!showLeftPanel ? "hidden" : ""}`}>
                  <DriverPanel raceId={selectedCircuit.raceId} />
                </aside>
                <div className="main-content">
                  {viewMode === "delta" ? (
                    <DeltaGrid
                      raceId={selectedCircuit.raceId}
                      totalLaps={selectedCircuit.totalLaps}
                    />
                  ) : (
                    <FirstLapMarkets
                      raceId={selectedCircuit.raceId}
                    />
                  )}
                </div>
                <aside className={`right-panel ${!showRightPanel ? "hidden" : ""}`}>
                  <SidePanel raceId={selectedCircuit.raceId} />
                </aside>
              </div>
              <div className="panel-toggles">
                <button
                  className="panel-toggle left"
                  onClick={() => setShowLeftPanel(!showLeftPanel)}
                  title={showLeftPanel ? "Hide driver panel" : "Show driver panel"}
                >
                  {showLeftPanel ? "◀" : "▶"}
                </button>
                <button
                  className="panel-toggle right"
                  onClick={() => setShowRightPanel(!showRightPanel)}
                  title={showRightPanel ? "Hide strategy panel" : "Show strategy panel"}
                >
                  {showRightPanel ? "▶" : "◀"}
                </button>
              </div>
            </div>
          ) : (
            <div className="no-selection">
              <p>Select a season and race to view markets.</p>
            </div>
          )}
        </main>
      </div>
    </QueryClientProvider>
  );
}

export default App;
