import { useState, useEffect } from "react";
import { getOrPromptAddress, getUserAddress, isConnected, disconnectWallet } from "../config/stacks";
import { isStacksWalletInstalled } from "@stacks/connect";

export default function WalletConnect() {
  const [address, setAddress] = useState<string | null>(null);
  const [isConnecting, setIsConnecting] = useState(false);
  const [walletInstalled, setWalletInstalled] = useState(true);

  useEffect(() => {
    setAddress(getUserAddress());
    setWalletInstalled(isStacksWalletInstalled());
  }, []);

  const handleConnect = async () => {
    if (!walletInstalled) {
      window.open("https://www.hirowallet.io/", "_blank", "noopener,noreferrer");
      return;
    }

    setIsConnecting(true);
    try {
      const result = await getOrPromptAddress();
      if (result) {
        setAddress(result.address);
      }
    } catch (err) {
      console.error("Failed to connect wallet:", err);
    } finally {
      setIsConnecting(false);
    }
  };

  const handleDisconnect = () => {
    disconnectWallet();
    setAddress(null);
  };

  if (isConnected() && address) {
    return (
      <div className="wallet-info">
        <span>{address.slice(0, 6)}...{address.slice(-4)}</span>
        <button onClick={handleDisconnect}>Disconnect</button>
      </div>
    );
  }

  return (
    <button onClick={handleConnect} disabled={isConnecting}>
      {isConnecting ? "Connecting..." : walletInstalled ? "Connect Wallet" : "Install Hiro Wallet"}
    </button>
  );
}
