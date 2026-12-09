import { describe, it, expect } from "vitest";
import { Cl } from "@stacks/transactions";

describe("lmsr-math", () => {
  const deployer = "ST3N7D4F8TDBNPAN7W6CJ5RGF5DAW5MGHNEGTCR6R";

  it("should compute mul-fp correctly", async () => {
    const { result } = await simnet.callReadOnlyFn("lmsr-math", "mul-fp", [
      Cl.uint(2000000000n),
      Cl.uint(3000000000n),
    ], deployer);
    expect(result.type).toBe("uint");
    expect(result.value).toBe(6000000000n);
  });

  it("should compute div-fp correctly", async () => {
    const { result } = await simnet.callReadOnlyFn("lmsr-math", "div-fp", [
      Cl.uint(6000000000n),
      Cl.uint(2000000000n),
    ], deployer);
    expect(result.type).toBe("uint");
    expect(result.value).toBe(3000000000n);
  });

  it("should return 0 for div-fp with b=0", async () => {
    const { result } = await simnet.callReadOnlyFn("lmsr-math", "div-fp", [
      Cl.uint(1000n),
      Cl.uint(0n),
    ], deployer);
    expect(result.type).toBe("uint");
    expect(result.value).toBe(0n);
  });

  it("should return P (1e9) for exp-neg(0)", async () => {
    const { result } = await simnet.callReadOnlyFn("lmsr-math", "exp-neg", [Cl.uint(0n)], deployer);
    expect(result.type).toBe("uint");
    expect(result.value).toBe(1000000000n);
  });

  it("should return exp-neg between 0 and P for positive x", async () => {
    const { result } = await simnet.callReadOnlyFn("lmsr-math", "exp-neg", [Cl.uint(100000000n)], deployer);
    expect(result.type).toBe("uint");
    expect(result.value).toBeGreaterThan(0n);
    expect(result.value).toBeLessThan(1000000000n);
  });

  it("should return 1 for exp-neg(large x)", async () => {
    const { result } = await simnet.callReadOnlyFn("lmsr-math", "exp-neg", [Cl.uint(20000000000n)], deployer);
    expect(result.type).toBe("uint");
    expect(result.value).toBe(1n);
  });

  it("should compute ln-fixed(0) = 0", async () => {
    const { result } = await simnet.callReadOnlyFn("lmsr-math", "ln-fixed", [Cl.uint(0n)], deployer);
    expect(result.type).toBe("uint");
    expect(result.value).toBe(0n);
  });

  it("should compute ln-fixed(P) = ln(1) = 0", async () => {
    const { result } = await simnet.callReadOnlyFn("lmsr-math", "ln-fixed", [Cl.uint(1000000000n)], deployer);
    expect(result.type).toBe("uint");
    expect(result.value).toBe(0n);
  });

  it("should compute ln-fixed(2*P) ≈ ln(2) * P", async () => {
    const { result } = await simnet.callReadOnlyFn("lmsr-math", "ln-fixed", [Cl.uint(2000000000n)], deployer);
    expect(result.type).toBe("uint");
    expect(result.value).toBeGreaterThan(690000000n);
    expect(result.value).toBeLessThan(700000000n);
  });

  it("should return 0 for ln-fixed(x < P)", async () => {
    const { result } = await simnet.callReadOnlyFn("lmsr-math", "ln-fixed", [Cl.uint(500000000n)], deployer);
    expect(result.type).toBe("uint");
    expect(result.value).toBe(0n);
  });

  it("should compute cost-binary with b=0 returning 0", async () => {
    const { result } = await simnet.callReadOnlyFn("lmsr-math", "cost-binary", [Cl.uint(0n), Cl.uint(0n), Cl.uint(0n)], deployer);
    expect(result.type).toBe("uint");
    expect(result.value).toBe(0n);
  });

  it("should compute cost-binary with equal q0 and q1", async () => {
    const { result } = await simnet.callReadOnlyFn("lmsr-math", "cost-binary", [Cl.uint(1000000n), Cl.uint(1000000n), Cl.uint(500000000n)], deployer);
    expect(result.type).toBe("uint");
    expect(result.value).toBeGreaterThan(0n);
  });

  it("should compute binary-price with b=0 returning list(0,0)", async () => {
    const { result } = await simnet.callReadOnlyFn("lmsr-math", "binary-price", [Cl.uint(0n), Cl.uint(0n), Cl.uint(0n)], deployer);
    expect(result.type).toBe("list");
    expect(result.value).toHaveLength(2);
  });

  it("should compute binary-price with q0 > q1", async () => {
    const { result } = await simnet.callReadOnlyFn("lmsr-math", "binary-price", [Cl.uint(2000000n), Cl.uint(1000000n), Cl.uint(500000000n)], deployer);
    expect(result.type).toBe("list");
    expect(result.value).toHaveLength(2);
  });

  it("should compute max-subsidy with b=0 returning 0", async () => {
    const { result } = await simnet.callReadOnlyFn("lmsr-math", "max-subsidy", [Cl.uint(10n), Cl.uint(0n)], deployer);
    expect(result.type).toBe("uint");
    expect(result.value).toBe(0n);
  });

  it("should compute max-subsidy with non-zero b", async () => {
    const { result } = await simnet.callReadOnlyFn("lmsr-math", "max-subsidy", [Cl.uint(10n), Cl.uint(500000000n)], deployer);
    expect(result.type).toBe("uint");
    expect(result.value).toBeGreaterThan(0n);
  });

  it("should compute cost-of-trade for buy", async () => {
    const { result } = await simnet.callReadOnlyFn("lmsr-math", "cost-of-trade", [Cl.uint(1000n), Cl.uint(0n), Cl.uint(500000000n), Cl.uint(0n), Cl.uint(1000n), Cl.bool(true)], deployer);
    expect(result.type).toBe("uint");
    expect(result.value).toBeGreaterThan(0n);
  });

  it("should compute cost-of-trade for sell", async () => {
    const { result } = await simnet.callReadOnlyFn("lmsr-math", "cost-of-trade", [Cl.uint(1000n), Cl.uint(0n), Cl.uint(500000000n), Cl.uint(0n), Cl.uint(1000n), Cl.bool(false)], deployer);
    expect(result.type).toBe("uint");
    expect(result.value).toBeGreaterThanOrEqual(0n);
  });
});