const config = {
  solidity: {
    compilers: [
      {
        version: "0.8.24",
      },
    ],
  },
  networks: {
    somniaTestnet: {
      type: "http",
      url: "https://api-testnet.somnia.network",
     
      accounts: [],
    },
    somniaMainnet: {
      type: "http",
      url: "https://api.infra.mainnet.somnia.network",
      accounts: [],
    },
  },
  paths: {
    sources: "./src",
    artifacts: "./artifacts",
    cache: "./cache",
  },
};

export default config;