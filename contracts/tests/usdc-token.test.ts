import { describe, it, expect } from "vitest";
import { Cl } from "@stacks/transactions";

describe("usdc-token", () => {
  const deployer = "ST3N7D4F8TDBNPAN7W6CJ5RGF5DAW5MGHNEGTCR6R";
  const wallet1 = "ST119ZRVPZ7HJZPF0R5FGKXC00AWMPPJ3Z7MFMYP3";

  it("should return correct name", async () => {
    const { result } = await simnet.callReadOnlyFn("usdc-token", "get-name", [], deployer);
    expect(result).toBeOk(Cl.stringAscii("USD Coin"));
  });

  it("should return correct symbol", async () => {
    const { result } = await simnet.callReadOnlyFn("usdc-token", "get-symbol", [], deployer);
    expect(result).toBeOk(Cl.stringAscii("USDC"));
  });

  it("should return 6 decimals", async () => {
    const { result } = await simnet.callReadOnlyFn("usdc-token", "get-decimals", [], deployer);
    expect(result).toBeOk(Cl.uint(6n));
  });

  it("should mint tokens to deployer", async () => {
    const { result } = await simnet.callPublicFn("usdc-token", "mint", [
      Cl.uint(1000000n),
      Cl.principal(deployer),
    ], deployer);
    expect(result).toBeOk(Cl.bool(true));
  });

  it("should get balance after minting", async () => {
    await simnet.callPublicFn("usdc-token", "mint", [
      Cl.uint(1000000n),
      Cl.principal(deployer),
    ], deployer);
    const { result } = await simnet.callReadOnlyFn("usdc-token", "get-balance", [Cl.principal(deployer)], deployer);
    expect(result).toBeOk(Cl.uint(1000000n));
  });

  it("should reject mint from non-owner", async () => {
    const { result } = await simnet.callPublicFn("usdc-token", "mint", [
      Cl.uint(1000n),
      Cl.principal(deployer),
    ], wallet1);
    expect(result.type).toBe("err");
    expect(result.value.value).toBe(401n);
  });

  it("should transfer tokens between accounts", async () => {
    await simnet.callPublicFn("usdc-token", "mint", [
      Cl.uint(1000000n),
      Cl.principal(deployer),
    ], deployer);
    const { result } = await simnet.callPublicFn("usdc-token", "transfer", [
      Cl.uint(500000n),
      Cl.principal(deployer),
      Cl.principal(wallet1),
      Cl.none(),
    ], deployer);
    expect(result).toBeOk(Cl.bool(true));
  });

  it("should reject transfer with insufficient balance", async () => {
    const { result } = await simnet.callPublicFn("usdc-token", "transfer", [
      Cl.uint(500000n),
      Cl.principal(deployer),
      Cl.principal(wallet1),
      Cl.none(),
    ], wallet1);
    expect(result.type).toBe("err");
    expect(result.value.value).toBe(1n);
  });

  it("should get total supply", async () => {
    const { result } = await simnet.callReadOnlyFn("usdc-token", "get-total-supply", [], deployer);
    expect(result.type).toBe("ok");
  });

  it("should get token uri", async () => {
    const { result } = await simnet.callReadOnlyFn("usdc-token", "get-token-uri", [], deployer);
    expect(result.type).toBe("ok");
  });
});
