import { AppConfig, UserSession } from "@stacks/connect";
import { showConnect, openContractCall, type AuthOptions, type FinishedAuthData } from "@stacks/connect";
import { StacksTestnet, StacksMainnet } from "@stacks/network";
import type { StacksNetwork } from "@stacks/network";
import { Cl, type ClarityValue } from "@stacks/transactions";

export const NETWORK_MODE = (process.env.REACT_APP_STACKS_NETWORK || "testnet") as "testnet" | "mainnet";
export const NETWORK: StacksNetwork = NETWORK_MODE === "testnet" ? new StacksTestnet() : new StacksMainnet();

export const STACKS_RPC_URL = process.env.REACT_APP_STACKS_RPC_URL || "https://api-testnet.hiro.so";
export const STACKS_API_URL = process.env.REACT_APP_STACKS_API_URL || "https://api-testnet.hiro.so";

export const CONTRACT_DEPLOYER = process.env.REACT_APP_CONTRACT_DEPLOYER || "ST3N7D4F8TDBNPAN7W6CJ5RGF5DAW5MGHNEGTCR6R";

export const USDC_CONTRACT = process.env.REACT_APP_USDC_CONTRACT || `${CONTRACT_DEPLOYER}.usdc-token`;
export const LMSR_CONTRACT = process.env.REACT_APP_LMSR_CONTRACT || `${CONTRACT_DEPLOYER}.lmsr`;
export const LMSR_MATH_CONTRACT = process.env.REACT_APP_LMSR_MATH_CONTRACT || `${CONTRACT_DEPLOYER}.lmsr-math`;
export const LAP_GRID_FACTORY_CONTRACT = process.env.REACT_APP_LAP_GRID_FACTORY_CONTRACT || `${CONTRACT_DEPLOYER}.lap-grid-factory`;
export const DELTA_MARKET_CONTRACT = process.env.REACT_APP_DELTA_MARKET_CONTRACT || `${CONTRACT_DEPLOYER}.delta-market`;
export const ORACLE_ADAPTER_CONTRACT = process.env.REACT_APP_ORACLE_ADAPTER_CONTRACT || `${CONTRACT_DEPLOYER}.oracle-adapter`;
export const FIRST_LAP_MARKET_CONTRACT = process.env.REACT_APP_FIRST_LAP_MARKET_CONTRACT || `${CONTRACT_DEPLOYER}.first-lap-market`;
export const FIRST_LAP_FACTORY_CONTRACT = process.env.REACT_APP_FIRST_LAP_FACTORY_CONTRACT || `${CONTRACT_DEPLOYER}.first-lap-factory`;

export const USDC_DECIMALS = parseInt(process.env.REACT_APP_USDC_DECIMALS || "6", 10);

export const CONTRACTS = {
  USDC: USDC_CONTRACT,
  LMSR: LMSR_CONTRACT,
  LMSR_MATH: LMSR_MATH_CONTRACT,
  LAP_GRID_FACTORY: LAP_GRID_FACTORY_CONTRACT,
  DELTA_MARKET: DELTA_MARKET_CONTRACT,
  ORACLE_ADAPTER: ORACLE_ADAPTER_CONTRACT,
  FIRST_LAP_MARKET: FIRST_LAP_MARKET_CONTRACT,
  FIRST_LAP_FACTORY: FIRST_LAP_FACTORY_CONTRACT,
} as const;

export type ContractName = keyof typeof CONTRACTS;

export const appConfig = new AppConfig(["storage_write", "storage_read"]);
export const userSession = typeof window !== "undefined"
  ? new UserSession({ appConfig })
  : null;

export type { UserSession } from "@stacks/connect";
export type { StacksNetwork } from "@stacks/network";

export interface StacksAddress {
  address: string;
  genesisAddress: string;
}

const authOptions: AuthOptions = {
  redirectTo: "/",
  manifestPath: "/manifest.json",
  appDetails: {
    name: "PRIXICE",
    icon: "https://cdn.jsdelivr.net/gh/prixice/prixice-f1@main/public/favicon.svg",
  },
  userSession: userSession ?? undefined,
  onFinish: () => {
    window.location.reload();
  },
  onCancel: () => {
    console.log("Stacks Connect cancelled");
  },
};

export function connectWallet(): void {
  if (typeof window !== "undefined") {
    showConnect(authOptions);
  }
}

export function getOrPromptAddress(): Promise<StacksAddress | null> {
  if (userSession && userSession.isUserSignedIn()) {
    const userData = userSession.loadUserData();
    const address = userData?.profile?.stxAddress?.[NETWORK_MODE === "testnet" ? "testnet" : "mainnet"];
    if (address) {
      return Promise.resolve({ address, genesisAddress: address });
    }
  }

  return new Promise<StacksAddress | null>((resolve) => {
    connectWallet();
    resolve(null);
  });
}

export function signAndSendTransaction(
  contractAddress: string,
  contractName: string,
  functionName: string,
  functionArgs: ClarityValue[]
): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!userSession || !userSession.isUserSignedIn()) {
      reject(new Error("Not connected"));
      return;
    }

    const userData = userSession.loadUserData();
    const stxAddress = userData?.profile?.stxAddress?.[NETWORK_MODE === "testnet" ? "testnet" : "mainnet"];

    if (!stxAddress) {
      reject(new Error("No address available"));
      return;
    }

    openContractCall({
      contractAddress,
      contractName,
      functionName,
      functionArgs: functionArgs as any,
      network: NETWORK,
  userSession: userSession ?? undefined,
      stxAddress,
      appDetails: {
        name: "PRIXICE",
        icon: "https://cdn.jsdelivr.net/gh/prixice/prixice-f1@main/public/favicon.svg",
      },
      onFinish: (data: { txId: string }) => {
        resolve(data.txId);
      },
      onCancel: () => {
        reject(new Error("Transaction cancelled"));
      },
    });
  });
}

export function isConnected(): boolean {
  return userSession ? userSession.isUserSignedIn() : false;
}

export function getUserAddress(): string | null {
  if (userSession && userSession.isUserSignedIn()) {
    const userData = userSession.loadUserData();
    const address = userData?.profile?.stxAddress?.[NETWORK_MODE === "testnet" ? "testnet" : "mainnet"];
    return address || null;
  }
  return null;
}

export function disconnectWallet(): void {
  if (userSession && userSession.isUserSignedIn()) {
    userSession.signUserOut("/");
  }
}

export function redirectToSignIn(): void {
  if (typeof window !== "undefined") {
    showConnect(authOptions);
  }
}

export async function getUser(): Promise<any> {
  if (userSession && userSession.isUserSignedIn()) {
    return userSession.loadUserData();
  }
  return null;
}

export const contractAddresses = {
  usdc: `${CONTRACT_DEPLOYER}.usdc-token`,
  lmsr: `${CONTRACT_DEPLOYER}.lmsr`,
  lmsrMath: `${CONTRACT_DEPLOYER}.lmsr-math`,
  lapGridFactory: `${CONTRACT_DEPLOYER}.lap-grid-factory`,
  deltaMarket: `${CONTRACT_DEPLOYER}.delta-market`,
  oracleAdapter: `${CONTRACT_DEPLOYER}.oracle-adapter`,
  firstLapMarket: `${CONTRACT_DEPLOYER}.first-lap-market`,
  firstLapFactory: `${CONTRACT_DEPLOYER}.first-lap-factory`,
};
