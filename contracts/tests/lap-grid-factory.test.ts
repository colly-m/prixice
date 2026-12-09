import { describe, it, expect } from "vitest";
import { Cl } from "@stacks/transactions";

const DEPLOYER = "ST3N7D4F8TDBNPAN7W6CJ5RGF5DAW5MGHNEGTCR6R";
const WALLET_1 = "ST119ZRVPZ7HJZPF0R5FGKXC00AWMPPJ3Z7MFMYP3";

const ERR_NOT_OWNER = Cl.uint(100n);
const ERR_INVALID_LAPS = Cl.uint(101n);
const ERR_RACE_EXISTS = Cl.uint(102n);
const ERR_RACE_NOT_FOUND = Cl.uint(110n);

function makeRaceId(id: string = "MONDAY-2024") {
  return Cl.stringAscii(id);
}

describe("lap-grid-factory", () => {
  describe("defaults and getters", () => {
    it("should return default b (500000000)", async () => {
      const { result } = await simnet.callReadOnlyFn("lap-grid-factory", "get-default-b", [], DEPLOYER);
      expect(result).toBeUint(500000000n);
    });

    it("should return default fee-bp (250)", async () => {
      const { result } = await simnet.callReadOnlyFn("lap-grid-factory", "get-default-fee-bp", [], DEPLOYER);
      expect(result).toBeUint(250n);
    });

    it("should return default resolution-time (172800)", async () => {
      const { result } = await simnet.callReadOnlyFn("lap-grid-factory", "get-default-resolution-time", [], DEPLOYER);
      expect(result).toBeUint(172800n);
    });

    it("should return resolver (deployer)", async () => {
      const { result } = await simnet.callReadOnlyFn("lap-grid-factory", "get-resolver", [], DEPLOYER);
      expect(result).toBePrincipal(DEPLOYER);
    });

    it("should return true for is-owner when called by deployer", async () => {
      const { result } = await simnet.callReadOnlyFn("lap-grid-factory", "is-owner", [], DEPLOYER);
      expect(result).toBeBool(true);
    });

    it("should return false for is-owner when called by non-owner", async () => {
      const { result } = await simnet.callReadOnlyFn("lap-grid-factory", "is-owner", [], WALLET_1);
      expect(result).toBeBool(false);
    });
  });

  describe("set-defaults", () => {
    it("should set defaults successfully from owner", async () => {
      const { result } = await simnet.callPublicFn("lap-grid-factory", "set-defaults", [
        Cl.uint(600000000n),
        Cl.uint(300n),
        Cl.uint(200000n),
      ], DEPLOYER);
      expect(result).toBeOk(Cl.bool(true));
    });

    it("should reject set-defaults from non-owner", async () => {
      const { result } = await simnet.callPublicFn("lap-grid-factory", "set-defaults", [
        Cl.uint(600000000n),
        Cl.uint(300n),
        Cl.uint(200000n),
      ], WALLET_1);
      expect(result).toBeErr(ERR_NOT_OWNER);
    });

    it("should update default-b after set-defaults", async () => {
      await simnet.callPublicFn("lap-grid-factory", "set-defaults", [
        Cl.uint(600000000n),
        Cl.uint(300n),
        Cl.uint(200000n),
      ], DEPLOYER);
      const { result } = await simnet.callReadOnlyFn("lap-grid-factory", "get-default-b", [], DEPLOYER);
      expect(result).toBeUint(600000000n);
    });

    it("should update default-fee-bp after set-defaults", async () => {
      await simnet.callPublicFn("lap-grid-factory", "set-defaults", [
        Cl.uint(600000000n),
        Cl.uint(300n),
        Cl.uint(200000n),
      ], DEPLOYER);
      const { result } = await simnet.callReadOnlyFn("lap-grid-factory", "get-default-fee-bp", [], DEPLOYER);
      expect(result).toBeUint(300n);
    });
  });

  describe("set-resolver", () => {
    it("should set resolver successfully from owner", async () => {
      const { result } = await simnet.callPublicFn("lap-grid-factory", "set-resolver", [
        Cl.principal(WALLET_1),
      ], DEPLOYER);
      expect(result).toBeOk(Cl.bool(true));
    });

    it("should reject set-resolver from non-owner", async () => {
      const { result } = await simnet.callPublicFn("lap-grid-factory", "set-resolver", [
        Cl.principal(WALLET_1),
      ], WALLET_1);
      expect(result).toBeErr(ERR_NOT_OWNER);
    });

    it("should update resolver after set-resolver", async () => {
      await simnet.callPublicFn("lap-grid-factory", "set-resolver", [
        Cl.principal(WALLET_1),
      ], DEPLOYER);
      const { result } = await simnet.callReadOnlyFn("lap-grid-factory", "get-resolver", [], DEPLOYER);
      expect(result).toBePrincipal(WALLET_1);
    });
  });

  describe("create-race-markets", () => {
    it("should create race markets successfully for 5-lap race", async () => {
      const { result } = await simnet.callPublicFn("lap-grid-factory", "create-race-markets", [
        makeRaceId(),
        Cl.uint(5n),
      ], DEPLOYER);
      expect(result).toBeOk(Cl.uint(4n));
    });

    it("should create race markets successfully for 2-lap race (minimum)", async () => {
      const { result } = await simnet.callPublicFn("lap-grid-factory", "create-race-markets", [
        makeRaceId("RACE-2"),
        Cl.uint(2n),
      ], DEPLOYER);
      expect(result).toBeOk(Cl.uint(1n));
    });

    it("should reject create-race-markets from non-owner", async () => {
      const { result } = await simnet.callPublicFn("lap-grid-factory", "create-race-markets", [
        makeRaceId(),
        Cl.uint(5n),
      ], WALLET_1);
      expect(result).toBeErr(ERR_NOT_OWNER);
    });

    it("should reject create-race-markets with total-laps < 2", async () => {
      const { result } = await simnet.callPublicFn("lap-grid-factory", "create-race-markets", [
        makeRaceId("RACE-1"),
        Cl.uint(1n),
      ], DEPLOYER);
      expect(result).toBeErr(ERR_INVALID_LAPS);
    });

    it("should reject duplicate race-id", async () => {
      await simnet.callPublicFn("lap-grid-factory", "create-race-markets", [
        makeRaceId(),
        Cl.uint(5n),
      ], DEPLOYER);
      const { result } = await simnet.callPublicFn("lap-grid-factory", "create-race-markets", [
        makeRaceId(),
        Cl.uint(3n),
      ], DEPLOYER);
      expect(result).toBeErr(ERR_RACE_EXISTS);
    });

    it("should create different races successfully", async () => {
      const r1 = await simnet.callPublicFn("lap-grid-factory", "create-race-markets", [
        makeRaceId("RACE-A"),
        Cl.uint(5n),
      ], DEPLOYER);
      expect(r1.result).toBeOk(Cl.uint(4n));

      const r2 = await simnet.callPublicFn("lap-grid-factory", "create-race-markets", [
        makeRaceId("RACE-B"),
        Cl.uint(7n),
      ], DEPLOYER);
      expect(r2.result).toBeOk(Cl.uint(6n));
    });
  });

  describe("get-race", () => {
    it("should return some for an existing race", async () => {
      await simnet.callPublicFn("lap-grid-factory", "create-race-markets", [
        makeRaceId(),
        Cl.uint(5n),
      ], DEPLOYER);
      const { result } = await simnet.callReadOnlyFn("lap-grid-factory", "get-race", [makeRaceId()], DEPLOYER);
      expect(result.type).toBe("some");
    });

    it("should return none for a non-existent race", async () => {
      const { result } = await simnet.callReadOnlyFn("lap-grid-factory", "get-race", [makeRaceId("NOT-EXIST")], DEPLOYER);
      expect(result).toBeNone();
    });

    it("should return correct total-laps for existing race", async () => {
      await simnet.callPublicFn("lap-grid-factory", "create-race-markets", [
        makeRaceId(),
        Cl.uint(5n),
      ], DEPLOYER);
      const { result } = await simnet.callReadOnlyFn("lap-grid-factory", "get-race-total-laps", [makeRaceId()], DEPLOYER);
      expect(result).toBeOk(Cl.uint(5n));
    });

    it("should return ERR_RACE_NOT_FOUND for non-existent race total-laps", async () => {
      const { result } = await simnet.callReadOnlyFn("lap-grid-factory", "get-race-total-laps", [makeRaceId("NOT-EXIST")], DEPLOYER);
      expect(result).toBeErr(ERR_RACE_NOT_FOUND);
    });

    it("should return not finalized for fresh race", async () => {
      await simnet.callPublicFn("lap-grid-factory", "create-race-markets", [
        makeRaceId(),
        Cl.uint(5n),
      ], DEPLOYER);
      const { result } = await simnet.callReadOnlyFn("lap-grid-factory", "get-race-finalized", [makeRaceId()], DEPLOYER);
      expect(result).toBeOk(Cl.bool(false));
    });

    it("should return correct market-ids for existing race", async () => {
      await simnet.callPublicFn("lap-grid-factory", "create-race-markets", [
        makeRaceId(),
        Cl.uint(5n),
      ], DEPLOYER);
      const { result } = await simnet.callReadOnlyFn("lap-grid-factory", "get-race-market-ids", [makeRaceId()], DEPLOYER);
      expect(result.type).toBe("ok");
      const marketIds = result.value.value as any;
      expect(marketIds.length).toBe(4);
    });

    it("should return ERR_RACE_NOT_FOUND for non-existent race finalized", async () => {
      const { result } = await simnet.callReadOnlyFn("lap-grid-factory", "get-race-finalized", [makeRaceId("NOT-EXIST")], DEPLOYER);
      expect(result).toBeErr(ERR_RACE_NOT_FOUND);
    });

    it("should return ERR_RACE_NOT_FOUND for non-existent race market-ids", async () => {
      const { result } = await simnet.callReadOnlyFn("lap-grid-factory", "get-race-market-ids", [makeRaceId("NOT-EXIST")], DEPLOYER);
      expect(result).toBeErr(ERR_RACE_NOT_FOUND);
    });
  });

  describe("get-market-registry", () => {
    it("should return none for non-existent market", async () => {
      const { result } = await simnet.callReadOnlyFn("lap-grid-factory", "get-market-registry", [Cl.uint(999n)], DEPLOYER);
      expect(result).toBeNone();
    });

    it("should return some for an existing market (created via factory)", async () => {
      await simnet.callPublicFn("lap-grid-factory", "create-race-markets", [
        makeRaceId(),
        Cl.uint(5n),
      ], DEPLOYER);
      const { result } = await simnet.callReadOnlyFn("lap-grid-factory", "get-market-registry", [Cl.uint(1n)], DEPLOYER);
      expect(result.type).toBe("some");
    });
  });

  describe("finalize-race", () => {
    it("should finalize a race successfully", async () => {
      await simnet.callPublicFn("lap-grid-factory", "create-race-markets", [
        makeRaceId(),
        Cl.uint(5n),
      ], DEPLOYER);
      const { result } = await simnet.callPublicFn("lap-grid-factory", "finalize-race", [makeRaceId()], DEPLOYER);
      expect(result).toBeOk(Cl.bool(true));
    });

    it("should reject finalize-race from non-owner", async () => {
      const { result } = await simnet.callPublicFn("lap-grid-factory", "finalize-race", [makeRaceId()], WALLET_1);
      expect(result).toBeErr(ERR_NOT_OWNER);
    });

    it("should reject finalize-race for non-existent race", async () => {
      const { result } = await simnet.callPublicFn("lap-grid-factory", "finalize-race", [makeRaceId("NOT-EXIST")], DEPLOYER);
      expect(result).toBeErr(ERR_RACE_NOT_FOUND);
    });

    it("should mark race as finalized after finalize-race", async () => {
      await simnet.callPublicFn("lap-grid-factory", "create-race-markets", [
        makeRaceId(),
        Cl.uint(5n),
      ], DEPLOYER);
      await simnet.callPublicFn("lap-grid-factory", "finalize-race", [makeRaceId()], DEPLOYER);
      const { result } = await simnet.callReadOnlyFn("lap-grid-factory", "get-race-finalized", [makeRaceId()], DEPLOYER);
      expect(result).toBeOk(Cl.bool(true));
    });
  });
});