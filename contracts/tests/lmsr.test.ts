import { describe, it, expect } from "vitest";
import { Cl } from "@stacks/transactions";

const DEPLOYER = "ST3N7D4F8TDBNPAN7W6CJ5RGF5DAW5MGHNEGTCR6R";
const WALLET_1 = "ST119ZRVPZ7HJZPF0R5FGKXC00AWMPPJ3Z7MFMYP3";
const WALLET_2 = "ST11XD36C19FCVQRG80T58RXKV4GWF9SMN24RXTA6";

const OUTCOME_FAST = Cl.uint(0n);
const OUTCOME_SLOW = Cl.uint(1n);

const ERR_NOT_OWNER = Cl.uint(100n);
const ERR_NOT_RESOLVER = Cl.uint(101n);
const ERR_MARKET_NOT_OPEN = Cl.uint(102n);
const ERR_MARKET_NOT_FOUND = Cl.uint(110n);
const ERR_BAD_OUTCOME = Cl.uint(106n);
const ERR_ZERO_SHARES = Cl.uint(107n);
const ERR_NOT_ENOUGH_SHARES = Cl.uint(109n);
const ERR_B_ZERO = Cl.uint(111n);
const ERR_UNAUTHORIZED = Cl.uint(112n);
const ERR_ALREADY_RESOLVED = Cl.uint(113n);
const ERR_MAX_MARKETS = Cl.uint(118n);

const MINT_ARGS = [Cl.uint(1000000000n), Cl.principal(DEPLOYER)];

function makeMarketArgs(
  raceId = Cl.stringAscii("MONDAY-2024"),
  referenceLap = Cl.uint(1n),
  targetLap = Cl.uint(5n),
  b = Cl.uint(500000000n),
  feeBp = Cl.uint(250n),
  resolutionTime = Cl.uint(100000n),
  resolver = DEPLOYER
) {
  return [raceId, referenceLap, targetLap, b, feeBp, resolutionTime, Cl.principal(resolver)];
}

async function createAndOpenMarket() {
  await simnet.callPublicFn("lmsr", "create-market", makeMarketArgs(), DEPLOYER);
  await simnet.callPublicFn("usdc-token", "mint", MINT_ARGS, DEPLOYER);
  await simnet.callPublicFn("lmsr", "fund-and-open", [Cl.uint(1n), OUTCOME_FAST, Cl.uint(1000n)], DEPLOYER);
}

describe("lmsr", () => {
  it("should create a market successfully", async () => {
    const { result } = await simnet.callPublicFn("lmsr", "create-market", makeMarketArgs(), DEPLOYER);
    expect(result).toBeOk(Cl.uint(1n));
  });

  it("should reject create-market from non-owner", async () => {
    const { result } = await simnet.callPublicFn("lmsr", "create-market", makeMarketArgs(), WALLET_1);
    expect(result).toBeErr(ERR_NOT_OWNER);
  });

  it("should reject create-market with b=0", async () => {
    const { result } = await simnet.callPublicFn("lmsr", "create-market", makeMarketArgs(undefined, undefined, undefined, Cl.uint(0n)), DEPLOYER);
    expect(result).toBeErr(ERR_B_ZERO);
  });

  it("should reject create-market with fee-bp > 1000", async () => {
    const { result } = await simnet.callPublicFn("lmsr", "create-market", makeMarketArgs(undefined, undefined, undefined, undefined, Cl.uint(1001n)), DEPLOYER);
    expect(result).toBeErr(ERR_UNAUTHORIZED);
  });

  it("should get next market id (starts at 1)", async () => {
    const { result } = await simnet.callReadOnlyFn("lmsr", "get-next-market-id", [], DEPLOYER);
    expect(result).toBeUint(1n);
  });

  it("should increment market id after creating a market", async () => {
    await simnet.callPublicFn("lmsr", "create-market", makeMarketArgs(), DEPLOYER);
    const { result } = await simnet.callReadOnlyFn("lmsr", "get-next-market-id", [], DEPLOYER);
    expect(result).toBeUint(2n);
  });

  it("should get market details after creation", async () => {
    await simnet.callPublicFn("lmsr", "create-market", makeMarketArgs(), DEPLOYER);
    const { result } = await simnet.callReadOnlyFn("lmsr", "get-market", [Cl.uint(1n)], DEPLOYER);
    expect(result.type).toBe("some");
  });

  it("should reject get-market for non-existent market", async () => {
    const { result } = await simnet.callReadOnlyFn("lmsr", "get-market", [Cl.uint(999n)], DEPLOYER);
    expect(result).toBeNone();
  });

  it("should get owner", async () => {
    const { result } = await simnet.callReadOnlyFn("lmsr", "get-owner", [], DEPLOYER);
    expect(result).toBePrincipal(DEPLOYER);
  });

  it("should get fee recipient", async () => {
    const { result } = await simnet.callReadOnlyFn("lmsr", "get-fee-recipient", [], DEPLOYER);
    expect(result).toBePrincipal(DEPLOYER);
  });

  it("should fund-and-open a market", async () => {
    await createAndOpenMarket();
    const m = await simnet.callReadOnlyFn("lmsr", "get-market", [Cl.uint(1n)], DEPLOYER);
    expect(m.result.value.value.open.type).toBe("true");
  });

  it("should reject fund-and-open from non-owner", async () => {
    await simnet.callPublicFn("lmsr", "create-market", makeMarketArgs(), DEPLOYER);
    await simnet.callPublicFn("usdc-token", "mint", MINT_ARGS, DEPLOYER);
    const { result } = await simnet.callPublicFn("lmsr", "fund-and-open", [Cl.uint(1n), OUTCOME_FAST, Cl.uint(1000n)], WALLET_1);
    expect(result).toBeErr(ERR_NOT_OWNER);
  });

  it("should reject fund-and-open on already opened market", async () => {
    await createAndOpenMarket();
    const { result } = await simnet.callPublicFn("lmsr", "fund-and-open", [Cl.uint(1n), OUTCOME_FAST, Cl.uint(1000n)], DEPLOYER);
    expect(result).toBeErr(ERR_MARKET_NOT_OPEN);
  });

  it("should buy shares successfully", async () => {
    await createAndOpenMarket();
    await simnet.callPublicFn("usdc-token", "mint", MINT_ARGS, DEPLOYER);
    const { result } = await simnet.callPublicFn("lmsr", "buy", [Cl.uint(1n), OUTCOME_FAST, Cl.uint(1000n), Cl.uint(0n)], DEPLOYER);
    expect(result.type).toBe("ok");
  });

  it("should reject buy from closed market", async () => {
    await simnet.callPublicFn("lmsr", "create-market", makeMarketArgs(), DEPLOYER);
    const { result } = await simnet.callPublicFn("lmsr", "buy", [Cl.uint(1n), OUTCOME_FAST, Cl.uint(1000n), Cl.uint(0n)], DEPLOYER);
    expect(result).toBeErr(ERR_MARKET_NOT_OPEN);
  });

  it("should reject buy with zero shares", async () => {
    await createAndOpenMarket();
    const { result } = await simnet.callPublicFn("lmsr", "buy", [Cl.uint(1n), OUTCOME_FAST, Cl.uint(0n), Cl.uint(0n)], DEPLOYER);
    expect(result).toBeErr(ERR_ZERO_SHARES);
  });

  it("should reject buy with bad outcome", async () => {
    await createAndOpenMarket();
    const { result } = await simnet.callPublicFn("lmsr", "buy", [Cl.uint(1n), Cl.uint(2n), Cl.uint(1000n), Cl.uint(0n)], DEPLOYER);
    expect(result).toBeErr(ERR_BAD_OUTCOME);
  });

  it("should reject buy for non-existent market", async () => {
    const { result } = await simnet.callPublicFn("lmsr", "buy", [Cl.uint(999n), OUTCOME_FAST, Cl.uint(1000n), Cl.uint(0n)], DEPLOYER);
    expect(result).toBeErr(ERR_MARKET_NOT_FOUND);
  });

  it("should get balance after buying", async () => {
    await createAndOpenMarket();
    await simnet.callPublicFn("usdc-token", "mint", MINT_ARGS, DEPLOYER);
    await simnet.callPublicFn("lmsr", "buy", [Cl.uint(1n), OUTCOME_FAST, Cl.uint(1000n), Cl.uint(0n)], DEPLOYER);
    const { result } = await simnet.callReadOnlyFn("lmsr", "get-balance", [Cl.uint(1n), Cl.principal(DEPLOYER), OUTCOME_FAST], DEPLOYER);
    expect(result).toBeUint(2000n);
  });

  it("should get quantities after buying", async () => {
    await createAndOpenMarket();
    await simnet.callPublicFn("usdc-token", "mint", MINT_ARGS, DEPLOYER);
    await simnet.callPublicFn("lmsr", "buy", [Cl.uint(1n), OUTCOME_FAST, Cl.uint(1000n), Cl.uint(0n)], DEPLOYER);
    const { result } = await simnet.callReadOnlyFn("lmsr", "get-quantities", [Cl.uint(1n)], DEPLOYER);
    expect(result).toBeList([Cl.uint(2000n), Cl.uint(0n)]);
  });

  it("should quote buy cost", async () => {
    await createAndOpenMarket();
    const { result } = await simnet.callReadOnlyFn("lmsr", "quote-buy-cost", [Cl.uint(1n), OUTCOME_FAST, Cl.uint(500n)], DEPLOYER);
    expect(result.type).toBe("uint");
  });

  it("should reject quote-buy-cost for non-existent market (returns 0)", async () => {
    const { result } = await simnet.callReadOnlyFn("lmsr", "quote-buy-cost", [Cl.uint(999n), OUTCOME_FAST, Cl.uint(500n)], DEPLOYER);
    expect(result).toBeUint(0n);
  });

  it("should sell shares successfully", async () => {
    await createAndOpenMarket();
    await simnet.callPublicFn("usdc-token", "mint", MINT_ARGS, DEPLOYER);
    await simnet.callPublicFn("lmsr", "buy", [Cl.uint(1n), OUTCOME_FAST, Cl.uint(1000n), Cl.uint(0n)], DEPLOYER);
    const { result } = await simnet.callPublicFn("lmsr", "sell", [Cl.uint(1n), OUTCOME_FAST, Cl.uint(500n), Cl.uint(0n)], DEPLOYER);
    expect(result.type).toBe("ok");
  });

  it("should reject sell with insufficient shares", async () => {
    await createAndOpenMarket();
    const { result } = await simnet.callPublicFn("lmsr", "sell", [Cl.uint(1n), OUTCOME_FAST, Cl.uint(9999n), Cl.uint(0n)], DEPLOYER);
    expect(result).toBeErr(ERR_NOT_ENOUGH_SHARES);
  });

  it("should reject sell with zero shares", async () => {
    await createAndOpenMarket();
    const { result } = await simnet.callPublicFn("lmsr", "sell", [Cl.uint(1n), OUTCOME_FAST, Cl.uint(0n), Cl.uint(0n)], DEPLOYER);
    expect(result).toBeErr(ERR_ZERO_SHARES);
  });

  it("should reject sell from closed market", async () => {
    const { result } = await simnet.callPublicFn("lmsr", "sell", [Cl.uint(999n), OUTCOME_FAST, Cl.uint(100n), Cl.uint(0n)], DEPLOYER);
    expect(result).toBeErr(ERR_MARKET_NOT_FOUND);
  });

  it("should quote sell proceeds", async () => {
    await createAndOpenMarket();
    const { result } = await simnet.callReadOnlyFn("lmsr", "quote-sell-proceeds", [Cl.uint(1n), OUTCOME_FAST, Cl.uint(500n)], DEPLOYER);
    expect(result.type).toBe("uint");
  });

  it("should get price for market", async () => {
    await createAndOpenMarket();
    const { result } = await simnet.callReadOnlyFn("lmsr", "get-price", [Cl.uint(1n), OUTCOME_FAST], DEPLOYER);
    expect(result.type).toBe("uint");
  });

  it("should resolve a market", async () => {
    await createAndOpenMarket();
    const { result } = await simnet.callPublicFn("lmsr", "resolve", [Cl.uint(1n), OUTCOME_FAST], DEPLOYER);
    expect(result).toBeOk(Cl.uint(0n));
  });

  it("should reject resolve from non-resolver", async () => {
    await simnet.callPublicFn("lmsr", "create-market", makeMarketArgs(), DEPLOYER);
    const { result } = await simnet.callPublicFn("lmsr", "resolve", [Cl.uint(1n), OUTCOME_FAST], WALLET_1);
    expect(result).toBeErr(ERR_NOT_RESOLVER);
  });

  it("should reject resolve with bad outcome", async () => {
    await simnet.callPublicFn("lmsr", "create-market", makeMarketArgs(), DEPLOYER);
    const { result } = await simnet.callPublicFn("lmsr", "resolve", [Cl.uint(1n), Cl.uint(2n)], DEPLOYER);
    expect(result).toBeErr(ERR_BAD_OUTCOME);
  });

  it("should reject resolve for non-existent market", async () => {
    const { result } = await simnet.callPublicFn("lmsr", "resolve", [Cl.uint(999n), OUTCOME_FAST], DEPLOYER);
    expect(result).toBeErr(ERR_MARKET_NOT_FOUND);
  });

  it("should reject resolve already resolved market", async () => {
    await simnet.callPublicFn("lmsr", "create-market", makeMarketArgs(), DEPLOYER);
    await simnet.callPublicFn("lmsr", "resolve", [Cl.uint(1n), OUTCOME_FAST], DEPLOYER);
    const { result } = await simnet.callPublicFn("lmsr", "resolve", [Cl.uint(1n), OUTCOME_FAST], DEPLOYER);
    expect(result).toBeErr(ERR_ALREADY_RESOLVED);
  });

  it("should allow dispute before resolution", async () => {
    await simnet.callPublicFn("lmsr", "create-market", makeMarketArgs(), DEPLOYER);
    const { result } = await simnet.callPublicFn("lmsr", "dispute", [Cl.uint(1n)], DEPLOYER);
    expect(result).toBeOk(Cl.bool(true));
  });

  it("should reject dispute from non-resolver", async () => {
    await simnet.callPublicFn("lmsr", "create-market", makeMarketArgs(), DEPLOYER);
    const { result } = await simnet.callPublicFn("lmsr", "dispute", [Cl.uint(1n)], WALLET_1);
    expect(result).toBeErr(ERR_NOT_RESOLVER);
  });

  it("should allow resolve-dispute after dispute", async () => {
    await simnet.callPublicFn("lmsr", "create-market", makeMarketArgs(), DEPLOYER);
    await simnet.callPublicFn("lmsr", "dispute", [Cl.uint(1n)], DEPLOYER);
    const { result } = await simnet.callPublicFn("lmsr", "resolve-dispute", [Cl.uint(1n), OUTCOME_FAST], DEPLOYER);
    expect(result).toBeOk(Cl.uint(0n));
  });

  it("should claim winnings after resolution", async () => {
    await createAndOpenMarket();
    await simnet.callPublicFn("usdc-token", "mint", MINT_ARGS, DEPLOYER);
    await simnet.callPublicFn("lmsr", "buy", [Cl.uint(1n), OUTCOME_FAST, Cl.uint(1000n), Cl.uint(0n)], DEPLOYER);
    await simnet.callPublicFn("lmsr", "resolve", [Cl.uint(1n), OUTCOME_FAST], DEPLOYER);
    const { result } = await simnet.callPublicFn("lmsr", "claim", [Cl.uint(1n)], DEPLOYER);
    expect(result.type).toBe("ok");
  });

  it("should reject claim on unresolved market", async () => {
    await createAndOpenMarket();
    const { result } = await simnet.callPublicFn("lmsr", "claim", [Cl.uint(1n)], DEPLOYER);
    expect(result).toBeErr(ERR_ALREADY_RESOLVED);
  });

  it("should reject claim on non-existent market", async () => {
    const { result } = await simnet.callPublicFn("lmsr", "claim", [Cl.uint(999n)], DEPLOYER);
    expect(result).toBeErr(ERR_MARKET_NOT_FOUND);
  });

  it("should claim-for after resolution", async () => {
    await createAndOpenMarket();
    await simnet.callPublicFn("usdc-token", "mint", MINT_ARGS, DEPLOYER);
    await simnet.callPublicFn("lmsr", "buy", [Cl.uint(1n), OUTCOME_FAST, Cl.uint(1000n), Cl.uint(0n)], DEPLOYER);
    await simnet.callPublicFn("lmsr", "resolve", [Cl.uint(1n), OUTCOME_FAST], DEPLOYER);
    const { result } = await simnet.callPublicFn("lmsr", "claim-for", [Cl.uint(1n), Cl.principal(DEPLOYER)], DEPLOYER);
    expect(result.type).toBe("ok");
  });

  it("should reject claim-for on unresolved market", async () => {
    await simnet.callPublicFn("lmsr", "create-market", makeMarketArgs(), DEPLOYER);
    const { result } = await simnet.callPublicFn("lmsr", "claim-for", [Cl.uint(1n), Cl.principal(WALLET_1)], DEPLOYER);
    expect(result).toBeErr(ERR_ALREADY_RESOLVED);
  });

  it("should reject claim-for from unauthorized caller", async () => {
    await createAndOpenMarket();
    await simnet.callPublicFn("usdc-token", "mint", MINT_ARGS, DEPLOYER);
    await simnet.callPublicFn("lmsr", "buy", [Cl.uint(1n), OUTCOME_FAST, Cl.uint(1000n), Cl.uint(0n)], DEPLOYER);
    await simnet.callPublicFn("lmsr", "resolve", [Cl.uint(1n), OUTCOME_FAST], DEPLOYER);
    const { result } = await simnet.callPublicFn("lmsr", "claim-for", [Cl.uint(1n), Cl.principal(DEPLOYER)], WALLET_1);
    expect(result).toBeErr(ERR_UNAUTHORIZED);
  });

  it("should allow claim-for by contract owner", async () => {
    await createAndOpenMarket();
    await simnet.callPublicFn("usdc-token", "mint", MINT_ARGS, DEPLOYER);
    await simnet.callPublicFn("lmsr", "buy", [Cl.uint(1n), OUTCOME_FAST, Cl.uint(1000n), Cl.uint(0n)], DEPLOYER);
    await simnet.callPublicFn("lmsr", "resolve", [Cl.uint(1n), OUTCOME_FAST], DEPLOYER);
    const { result } = await simnet.callPublicFn("lmsr", "claim-for", [Cl.uint(1n), Cl.principal(WALLET_1)], DEPLOYER);
    expect(result).toBeErr(ERR_ZERO_SHARES);
  });

  it("should return false for is-settled on unresolved market", async () => {
    await simnet.callPublicFn("lmsr", "create-market", makeMarketArgs(), DEPLOYER);
    const { result } = await simnet.callReadOnlyFn("lmsr", "is-settled", [Cl.uint(1n)], DEPLOYER);
    expect(result).toBeOk(Cl.bool(false));
  });

  it("should return true for is-settled on resolved market", async () => {
    await createAndOpenMarket();
    await simnet.callPublicFn("lmsr", "resolve", [Cl.uint(1n), OUTCOME_FAST], DEPLOYER);
    const { result } = await simnet.callReadOnlyFn("lmsr", "is-settled", [Cl.uint(1n)], DEPLOYER);
    expect(result).toBeOk(Cl.bool(true));
  });

  it("should return error for is-settled on non-existent market", async () => {
    const { result } = await simnet.callReadOnlyFn("lmsr", "is-settled", [Cl.uint(999n)], DEPLOYER);
    expect(result).toBeErr(ERR_MARKET_NOT_FOUND);
  });
});
