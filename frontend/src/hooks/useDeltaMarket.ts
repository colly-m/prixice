import { useState, useEffect, useCallback } from "react";
import { Cl, type ClarityValue } from "@stacks/transactions";
import {
  signAndSendTransaction,
  getOrPromptAddress,
  disconnectWallet,
  getUserAddress,
  contractAddresses,
} from "../config/stacks";

export interface DeltaMarketData {
  referenceLap: number;
  targetLap: number;
  open: boolean;
  resolved: boolean;
  quantities: [bigint, bigint];
  fasterShares: bigint;
  slowerShares: bigint;
  winner: number;
  winnerPrice: bigint;
}

export interface MarketPosition {
  faster: bigint;
  slower: bigint;
}

const OUTCOME_FAST = 0;
const OUTCOME_SLOW = 1;

export function useStacksAccount() {
  const [address, setAddress] = useState<string | null>(null);
  const [isConnecting, setIsConnecting] = useState(false);
  const [connected, setConnected] = useState(false);

  const connect = useCallback(async () => {
    setIsConnecting(true);
    try {
      const result = await getOrPromptAddress();
      if (result) {
        setAddress(result.address);
        setConnected(true);
      }
    } catch (err) {
      console.error("Connect failed:", err);
    } finally {
      setIsConnecting(false);
    }
  }, []);

  const disconnect = useCallback(() => {
    disconnectWallet();
    setAddress(null);
    setConnected(false);
  }, []);

  useEffect(() => {
    const addr = getUserAddress();
    if (addr) {
      setAddress(addr);
      setConnected(true);
    }
  }, []);

  return { address, isConnecting, isConnected: connected, connect, disconnect };
}

function splitContract(contract: string): { contractAddress: string; contractName: string } {
  const [address, name] = contract.split(".");
  return { contractAddress: address, contractName: name };
}

export async function callContract(
  contract: string,
  functionName: string,
  functionArgs: ClarityValue[] = []
): Promise<string> {
  const { contractAddress, contractName } = splitContract(contract);
  return signAndSendTransaction(contractAddress, contractName, functionName, functionArgs);
}

export function useLmsrMarket(marketId: number | null) {
  const [data, setData] = useState<DeltaMarketData | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const fetchData = useCallback(async () => {
    if (!marketId) return;
    setIsLoading(true);
    try {
      setData({
        referenceLap: 0,
        targetLap: 0,
        open: false,
        resolved: false,
        quantities: [0n, 0n],
        fasterShares: 0n,
        slowerShares: 0n,
        winner: -1,
        winnerPrice: 0n,
      });
    } catch (err) {
      setError(err instanceof Error ? err : new Error("Unknown error"));
    } finally {
      setIsLoading(false);
    }
  }, [marketId]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  return { data, isLoading, error, refetch: fetchData };
}

export function useBuy() {
  const [isPending, setIsPending] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const buy = useCallback(async (
    marketId: number,
    outcome: number,
    shares: bigint,
    maxCostUsdc: bigint
  ) => {
    setIsPending(true);
    setError(null);
    try {
      await callContract(contractAddresses.lmsr, "buy", [
        Cl.uint(marketId),
        Cl.uint(outcome),
        Cl.uint(shares),
        Cl.uint(maxCostUsdc),
      ]);
      setIsSuccess(true);
    } catch (err) {
      setError(err instanceof Error ? err : new Error("Unknown error"));
    } finally {
      setIsPending(false);
    }
  }, []);

  return { buy, isPending, isSuccess, error };
}

export function useSell() {
  const [isPending, setIsPending] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const sell = useCallback(async (
    marketId: number,
    outcome: number,
    shares: bigint
  ) => {
    setIsPending(true);
    setError(null);
    try {
      await callContract(contractAddresses.lmsr, "sell", [
        Cl.uint(marketId),
        Cl.uint(outcome),
        Cl.uint(shares),
      ]);
      setIsSuccess(true);
    } catch (err) {
      setError(err instanceof Error ? err : new Error("Unknown error"));
    } finally {
      setIsPending(false);
    }
  }, []);

  return { sell, isPending, isSuccess, error };
}

export function useClaim() {
  const [isPending, setIsPending] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const claim = useCallback(async (marketId: number) => {
    setIsPending(true);
    setError(null);
    try {
      await callContract(contractAddresses.lmsr, "claim", [
        Cl.uint(marketId),
      ]);
      setIsSuccess(true);
    } catch (err) {
      setError(err instanceof Error ? err : new Error("Unknown error"));
    } finally {
      setIsPending(false);
    }
  }, []);

  return { claim, isPending, isSuccess, error };
}

export function useCreateMarket() {
  const [isPending, setIsPending] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const createMarket = useCallback(async (
    raceId: string,
    referenceLap: number,
    targetLap: number,
    b: bigint,
    feeBp: number,
    resolutionTime: number,
    resolver: string
  ) => {
    setIsPending(true);
    setError(null);
    try {
      await callContract(contractAddresses.lmsr, "create-market", [
        Cl.stringAscii(raceId),
        Cl.uint(referenceLap),
        Cl.uint(targetLap),
        Cl.uint(b),
        Cl.uint(feeBp),
        Cl.uint(resolutionTime),
        Cl.principal(resolver),
      ]);
      setIsSuccess(true);
    } catch (err) {
      setError(err instanceof Error ? err : new Error("Unknown error"));
    } finally {
      setIsPending(false);
    }
  }, []);

  return { createMarket, isPending, isSuccess, error };
}

export function useLapGridFactory(raceId: string | null, totalLaps: number) {
  const [marketIds, setMarketIds] = useState<number[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const fetchMarketIds = useCallback(async () => {
    if (!raceId) return;
    setIsLoading(true);
    try {
      setMarketIds([]);
    } catch (err) {
      setError(err instanceof Error ? err : new Error("Unknown error"));
    } finally {
      setIsLoading(false);
    }
  }, [raceId]);

  useEffect(() => {
    fetchMarketIds();
  }, [fetchMarketIds]);

  const marketCount = totalLaps - 1;
  const marketIndices = Array.from({ length: marketCount }, (_, i) => i + 1);

  return { marketIndices, marketIds, isLoading, error };
}

export function useMintUsdc() {
  const [isPending, setIsPending] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const mint = useCallback(async (amount: bigint, recipient: string) => {
    setIsPending(true);
    setError(null);
    try {
      await callContract(contractAddresses.usdc, "mint", [
        Cl.uint(amount),
        Cl.principal(recipient),
      ]);
      setIsSuccess(true);
    } catch (err) {
      setError(err instanceof Error ? err : new Error("Unknown error"));
    } finally {
      setIsPending(false);
    }
  }, []);

  return { mint, isPending, isSuccess, error };
}

export function useFundAndOpen() {
  const [isPending, setIsPending] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const fundAndOpen = useCallback(async (
    marketId: number,
    seedOutcome: number,
    seedShares: bigint
  ) => {
    setIsPending(true);
    setError(null);
    try {
      await callContract(contractAddresses.lmsr, "fund-and-open", [
        Cl.uint(marketId),
        Cl.uint(seedOutcome),
        Cl.uint(seedShares),
      ]);
      setIsSuccess(true);
    } catch (err) {
      setError(err instanceof Error ? err : new Error("Unknown error"));
    } finally {
      setIsPending(false);
    }
  }, []);

  return { fundAndOpen, isPending, isSuccess, error };
}

export const OUTCOME_FAST_CONST = OUTCOME_FAST;
export const OUTCOME_SLOW_CONST = OUTCOME_SLOW;

// ---- OracleAdapter Contract Reference Getters ----

export function useOracleAdapter() {
  const [data, setData] = useState<{
    lmsrContract: string;
    lapGridFactoryContract: string;
    firstLapMarketContract: string;
    firstLapFactoryContract: string;
  } | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const fetchData = useCallback(async () => {
    setIsLoading(true);
    try {
      const [lmsr, lapGrid, firstLapMarket, firstLapFactory] = await Promise.all([
        callContract(contractAddresses.oracleAdapter, "get-lmsr-contract", []),
        callContract(contractAddresses.oracleAdapter, "get-lap-grid-factory-contract", []),
        callContract(contractAddresses.oracleAdapter, "get-first-lap-market-contract", []),
        callContract(contractAddresses.oracleAdapter, "get-first-lap-factory-contract", []),
      ]);
      setData({
        lmsrContract: lmsr,
        lapGridFactoryContract: lapGrid,
        firstLapMarketContract: firstLapMarket,
        firstLapFactoryContract: firstLapFactory,
      });
    } catch (err) {
      setError(err instanceof Error ? err : new Error("Unknown error"));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  return { data, isLoading, error, refetch: fetchData };
}

// Get First Lap market IDs for a race via OracleAdapter
export function useFirstLapMarketIds(raceId: string | null) {
  const [marketIds, setMarketIds] = useState<number[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const fetchMarketIds = useCallback(async () => {
    if (!raceId) return;
    setIsLoading(true);
    try {
      const result = await callContract(contractAddresses.oracleAdapter, "get-first-lap-market-ids", [
        Cl.stringAscii(raceId),
      ]);
      // Result is a list of uints
      setMarketIds(result as unknown as number[]);
    } catch (err) {
      setError(err instanceof Error ? err : new Error("Unknown error"));
    } finally {
      setIsLoading(false);
    }
  }, [raceId]);

  useEffect(() => {
    fetchMarketIds();
  }, [fetchMarketIds]);

  return { marketIds, isLoading, error, refetch: fetchMarketIds };
}

// Get Delta market IDs for a race via OracleAdapter
export function useDeltaMarketIds(raceId: string | null) {
  const [marketIds, setMarketIds] = useState<number[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const fetchMarketIds = useCallback(async () => {
    if (!raceId) return;
    setIsLoading(true);
    try {
      const result = await callContract(contractAddresses.oracleAdapter, "get-delta-market-ids", [
        Cl.stringAscii(raceId),
      ]);
      setMarketIds(result as unknown as number[]);
    } catch (err) {
      setError(err instanceof Error ? err : new Error("Unknown error"));
    } finally {
      setIsLoading(false);
    }
  }, [raceId]);

  useEffect(() => {
    fetchMarketIds();
  }, [fetchMarketIds]);

  return { marketIds, isLoading, error, refetch: fetchMarketIds };
}

// Get a specific First Lap market's data
export function useFirstLapMarket(marketId: number | null) {
  const [data, setData] = useState<any>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const fetchData = useCallback(async () => {
    if (!marketId) return;
    setIsLoading(true);
    try {
      const result = await callContract(contractAddresses.oracleAdapter, "get-first-lap-market", [
        Cl.uint(marketId),
      ]);
      setData(result);
    } catch (err) {
      setError(err instanceof Error ? err : new Error("Unknown error"));
    } finally {
      setIsLoading(false);
    }
  }, [marketId]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  return { data, isLoading, error, refetch: fetchData };
}

// Check if a First Lap market is settled
export function useFirstLapMarketSettled(marketId: number | null) {
  const [isSettled, setIsSettled] = useState<boolean | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const checkSettled = useCallback(async () => {
    if (!marketId) return;
    setIsLoading(true);
    try {
      const result = await callContract(contractAddresses.oracleAdapter, "is-first-lap-market-settled", [
        Cl.uint(marketId),
      ]);
      setIsSettled(result as unknown as boolean);
    } catch (err) {
      setError(err instanceof Error ? err : new Error("Unknown error"));
    } finally {
      setIsLoading(false);
    }
  }, [marketId]);

  useEffect(() => {
    checkSettled();
  }, [checkSettled]);

  return { isSettled, isLoading, error, refetch: checkSettled };
}
