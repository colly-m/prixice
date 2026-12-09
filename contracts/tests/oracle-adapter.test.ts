import { describe, it, expect } from "vitest";
import { Cl } from "@stacks/transactions";

const DEPLOYER = "ST3N7D4F8TDBNPAN7W6CJ5RGF5DAW5MGHNEGTCR6R";
const WALLET_1 = "ST119ZRVPZ7HJZPF0R5FGKXC00AWMPPJ3Z7MFMYP3";

const ERR_NOT_AUTHORIZED = Cl.uint(100n);
const ERR_RACE_NOT_FINALIZED = Cl.uint(101n);
const ERR_LAP_INVALID = Cl.uint(102n);
const ERR_RACE_ALREADY_FINALIZED = Cl.uint(103n);
const ERR_NO_RESULTS = Cl.uint(104n);
const ERR_NOT_OWNER = Cl.uint(105n);

const RACE_ID = "MONDAY-2024";

function driverHashHex(seed: number): string {
  const hex = seed.toString(16).padStart(64, "0");
  return "0x" + hex;
}

function makeLap(lapNumber: number, bestTime: number, valid: boolean) {
  return Cl.tuple({
    "lap-number": Cl.uint(lapNumber),
    "best-time": Cl.uint(bestTime),
    "driver-hash": Cl.bufferFromHex(driverHashHex(lapNumber)),
    "valid": Cl.bool(valid),
  });
}

function makeConstructor(hashHex: string, avgTime: number, lapCount: number) {
  return Cl.tuple({
    "constructor-hash": Cl.bufferFromHex(hashHex),
    "avg-time-ms": Cl.uint(avgTime),
    "lap-count": Cl.uint(lapCount),
  });
}

function makeResult(hashHex: string, driverCode: string) {
  return Cl.tuple({
    "driver-hash": Cl.bufferFromHex(hashHex),
    "driver-code": Cl.stringAscii(driverCode),
  });
}

describe("oracle-adapter", () => {
  describe("access control", () => {
    it("should authorize deployer as owner", async () => {
      const { result } = await simnet.callPublicFn("oracle-adapter", "authorize-submitter", [
        Cl.principal(WALLET_1),
      ], DEPLOYER);
      expect(result).toBeOk(Cl.bool(true));
    });

    it("should allow submit-race-data from authorized submitter (owner by default)", async () => {
      const { result } = await simnet.callPublicFn("oracle-adapter", "submit-race-data", [
        Cl.stringAscii("AUTH-TEST-1"),
        Cl.list([makeLap(1, 80000, true)]),
      ], DEPLOYER);
      expect(result).toBeOk(Cl.bool(true));
    });

    it("should reject submit-race-data from non-authorized (non-owner)", async () => {
      const { result } = await simnet.callPublicFn("oracle-adapter", "submit-race-data", [
        Cl.stringAscii("AUTH-TEST-2"),
        Cl.list([makeLap(1, 80000, true)]),
      ], WALLET_1);
      expect(result).toBeErr(ERR_NOT_AUTHORIZED);
    });

    it("should reject submit-race-results from non-authorized", async () => {
      const { result } = await simnet.callPublicFn("oracle-adapter", "submit-race-results", [
        Cl.stringAscii("AUTH-RESULTS-1"),
        Cl.list([makeResult(driverHashHex(1), "VER")]),
      ], WALLET_1);
      expect(result).toBeErr(ERR_NOT_AUTHORIZED);
    });

    it("should reject submit-fast-driver from non-authorized", async () => {
      const { result } = await simnet.callPublicFn("oracle-adapter", "submit-fast-driver", [
        Cl.stringAscii("AUTH-FAST-1"),
        Cl.bufferFromHex(driverHashHex(1)),
        Cl.stringAscii("VER"),
        Cl.uint(75000),
      ], WALLET_1);
      expect(result).toBeErr(ERR_NOT_AUTHORIZED);
    });

    it("should reject submit-constructor-data from non-authorized", async () => {
      const { result } = await simnet.callPublicFn("oracle-adapter", "submit-constructor-data", [
        Cl.stringAscii("AUTH-CONST-1"),
        Cl.list([makeConstructor(driverHashHex(1), 80000, 10)]),
      ], WALLET_1);
      expect(result).toBeErr(ERR_NOT_AUTHORIZED);
    });

    it("should reject finalize-race from non-authorized", async () => {
      const { result } = await simnet.callPublicFn("oracle-adapter", "finalize-race", [
        Cl.stringAscii("NON-EXISTENT"),
      ], WALLET_1);
      expect(result).toBeErr(ERR_NOT_AUTHORIZED);
    });

    it("should reject set-contract-owner from non-owner", async () => {
      const { result } = await simnet.callPublicFn("oracle-adapter", "set-contract-owner", [
        Cl.principal(WALLET_1),
      ], WALLET_1);
      expect(result).toBeErr(ERR_NOT_OWNER);
    });

    it("should allow set-contract-owner from owner", async () => {
      const { result } = await simnet.callPublicFn("oracle-adapter", "set-contract-owner", [
        Cl.principal(WALLET_1),
      ], DEPLOYER);
      expect(result).toBeOk(Cl.bool(true));
    });

    it("should allow authorize-submitter from owner", async () => {
      const { result } = await simnet.callPublicFn("oracle-adapter", "authorize-submitter", [
        Cl.principal(WALLET_1),
      ], DEPLOYER);
      expect(result).toBeOk(Cl.bool(true));
    });

    it("should allow revoke-submitter from owner", async () => {
      await simnet.callPublicFn("oracle-adapter", "authorize-submitter", [
        Cl.principal(WALLET_1),
      ], DEPLOYER);
      const { result } = await simnet.callPublicFn("oracle-adapter", "revoke-submitter", [
        Cl.principal(WALLET_1),
      ], DEPLOYER);
      expect(result).toBeOk(Cl.bool(true));
    });
  });

  describe("submit-race-data", () => {
    it("should submit single lap and store it", async () => {
      await simnet.callPublicFn("oracle-adapter", "submit-race-data", [
        Cl.stringAscii("DATA-TEST-1"),
        Cl.list([makeLap(1, 80000, true)]),
      ], DEPLOYER);

      const { result } = await simnet.callReadOnlyFn("oracle-adapter", "get-lap-time", [
        Cl.stringAscii("DATA-TEST-1"),
        Cl.uint(1),
      ], DEPLOYER);
      expect(result.type).toBe("ok");
      expect(result.value.value).toBe(80000n);
    });

    it("should submit multiple laps", async () => {
      const { result } = await simnet.callPublicFn("oracle-adapter", "submit-race-data", [
        Cl.stringAscii("DATA-TEST-3"),
        Cl.list([
          makeLap(1, 80000, true),
          makeLap(2, 81000, true),
          makeLap(5, 85000, true),
        ]),
      ], DEPLOYER);
      expect(result).toBeOk(Cl.bool(true));
    });

    it("should handle out-of-order lap submission", async () => {
      await simnet.callPublicFn("oracle-adapter", "submit-race-data", [
        Cl.stringAscii("DATA-ORDER-1"),
        Cl.list([makeLap(10, 80000, true)]),
      ], DEPLOYER);
      const { result } = await simnet.callReadOnlyFn("oracle-adapter", "get-lap-time", [
        Cl.stringAscii("DATA-ORDER-1"),
        Cl.uint(10),
      ], DEPLOYER);
      expect(result.type).toBe("ok");
      expect(result.value.value).toBe(80000n);
    });
  });

  describe("submit-race-results", () => {
    it("should submit race results with winner", async () => {
      const { result } = await simnet.callPublicFn("oracle-adapter", "submit-race-results", [
        Cl.stringAscii("RESULTS-TEST-1"),
        Cl.list([
          makeResult(driverHashHex(1), "VER"),
          makeResult(driverHashHex(2), "HAM"),
        ]),
      ], DEPLOYER);
      expect(result).toBeOk(Cl.bool(true));
    });

    it("should reject submit-race-results with empty list", async () => {
      const { result } = await simnet.callPublicFn("oracle-adapter", "submit-race-results", [
        Cl.stringAscii("RESULTS-EMPTY"),
        Cl.list([]),
      ], DEPLOYER);
      expect(result).toBeErr(ERR_NO_RESULTS);
    });
  });

  describe("submit-fast-driver", () => {
    it("should submit fast driver data", async () => {
      const { result } = await simnet.callPublicFn("oracle-adapter", "submit-fast-driver", [
        Cl.stringAscii("FAST-TEST-1"),
        Cl.bufferFromHex(driverHashHex(1)),
        Cl.stringAscii("VER"),
        Cl.uint(75000),
      ], DEPLOYER);
      expect(result).toBeOk(Cl.bool(true));
    });
  });

  describe("submit-constructor-data", () => {
    it("should submit constructor data", async () => {
      const { result } = await simnet.callPublicFn("oracle-adapter", "submit-constructor-data", [
        Cl.stringAscii("CONST-TEST-1"),
        Cl.list([
          makeConstructor(driverHashHex(1), 80000, 10),
          makeConstructor(driverHashHex(2), 82000, 10),
        ]),
      ], DEPLOYER);
      expect(result).toBeOk(Cl.bool(true));
    });

    it("should deduplicate constructor hashes", async () => {
      const { result } = await simnet.callPublicFn("oracle-adapter", "submit-constructor-data", [
        Cl.stringAscii("CONST-DEDUP-1"),
        Cl.list([
          makeConstructor(driverHashHex(1), 80000, 10),
          makeConstructor(driverHashHex(1), 85000, 5),
        ]),
      ], DEPLOYER);
      expect(result).toBeOk(Cl.bool(true));
    });
  });

  describe("finalize-race", () => {
    it("should finalize a race after submission", async () => {
      await simnet.callPublicFn("oracle-adapter", "submit-race-data", [
        Cl.stringAscii("FINALIZE-TEST-1"),
        Cl.list([makeLap(1, 80000, true)]),
      ], DEPLOYER);

      const { result } = await simnet.callPublicFn("oracle-adapter", "finalize-race", [
        Cl.stringAscii("FINALIZE-TEST-1"),
      ], DEPLOYER);
      expect(result).toBeOk(Cl.bool(true));
    });

    it("should reject finalize on non-existent race with ERR_NO_RESULTS (not ERR_NOT_AUTHORIZED)", async () => {
      const { result } = await simnet.callPublicFn("oracle-adapter", "finalize-race", [
        Cl.stringAscii("NON-EXISTENT-RACE"),
      ], DEPLOYER);
      expect(result).toBeErr(ERR_NO_RESULTS);
    });

    it("should reject double finalize", async () => {
      await simnet.callPublicFn("oracle-adapter", "submit-race-data", [
        Cl.stringAscii("DOUBLE-FINALIZE"),
        Cl.list([makeLap(1, 80000, true)]),
      ], DEPLOYER);
      await simnet.callPublicFn("oracle-adapter", "finalize-race", [
        Cl.stringAscii("DOUBLE-FINALIZE"),
      ], DEPLOYER);
      const { result } = await simnet.callPublicFn("oracle-adapter", "finalize-race", [
        Cl.stringAscii("DOUBLE-FINALIZE"),
      ], DEPLOYER);
      expect(result).toBeErr(ERR_RACE_ALREADY_FINALIZED);
    });

    it("should mark race as finalized", async () => {
      await simnet.callPublicFn("oracle-adapter", "submit-race-data", [
        Cl.stringAscii("MARKED-FINALIZED"),
        Cl.list([makeLap(1, 80000, true)]),
      ], DEPLOYER);
      await simnet.callPublicFn("oracle-adapter", "finalize-race", [
        Cl.stringAscii("MARKED-FINALIZED"),
      ], DEPLOYER);
      const { result } = await simnet.callReadOnlyFn("oracle-adapter", "is-race-finalized", [
        Cl.stringAscii("MARKED-FINALIZED"),
      ], DEPLOYER);
      expect(result).toBeBool(true);
    });
  });

  describe("resolve-delta (permissionless read)", () => {
    it("should resolve-delta after finalization (faster)", async () => {
      await simnet.callPublicFn("oracle-adapter", "submit-race-data", [
        Cl.stringAscii("DELTA-TEST-1"),
        Cl.list([
          makeLap(1, 80000, true),
          makeLap(2, 75000, true),
        ]),
      ], DEPLOYER);
      await simnet.callPublicFn("oracle-adapter", "finalize-race", [
        Cl.stringAscii("DELTA-TEST-1"),
      ], DEPLOYER);

      const { result } = await simnet.callReadOnlyFn("oracle-adapter", "resolve-delta", [
        Cl.stringAscii("DELTA-TEST-1"),
        Cl.uint(1),
        Cl.uint(2),
      ], DEPLOYER);
      expect(result.type).toBe("ok");
      expect(result.value.type).toBe("true");
    });

    it("should return false when target lap is slower", async () => {
      await simnet.callPublicFn("oracle-adapter", "submit-race-data", [
        Cl.stringAscii("DELTA-TEST-2"),
        Cl.list([
          makeLap(1, 75000, true),
          makeLap(2, 80000, true),
        ]),
      ], DEPLOYER);
      await simnet.callPublicFn("oracle-adapter", "finalize-race", [
        Cl.stringAscii("DELTA-TEST-2"),
      ], DEPLOYER);

      const { result } = await simnet.callReadOnlyFn("oracle-adapter", "resolve-delta", [
        Cl.stringAscii("DELTA-TEST-2"),
        Cl.uint(1),
        Cl.uint(2),
      ], DEPLOYER);
      expect(result.type).toBe("ok");
      expect(result.value.type).toBe("false");
    });

    it("should reject resolve-delta on non-finalized race", async () => {
      await simnet.callPublicFn("oracle-adapter", "submit-race-data", [
        Cl.stringAscii("DELTA-NO-FINAL"),
        Cl.list([makeLap(1, 80000, true)]),
      ], DEPLOYER);

      const { result } = await simnet.callReadOnlyFn("oracle-adapter", "resolve-delta", [
        Cl.stringAscii("DELTA-NO-FINAL"),
        Cl.uint(1),
        Cl.uint(1),
      ], DEPLOYER);
      expect(result).toBeErr(ERR_RACE_NOT_FINALIZED);
    });

    it("should reject resolve-delta for invalid target lap", async () => {
      await simnet.callPublicFn("oracle-adapter", "submit-race-data", [
        Cl.stringAscii("DELTA-INVALID-LAP"),
        Cl.list([makeLap(1, 80000, true)]),
      ], DEPLOYER);
      await simnet.callPublicFn("oracle-adapter", "finalize-race", [
        Cl.stringAscii("DELTA-INVALID-LAP"),
      ], DEPLOYER);

      const { result } = await simnet.callReadOnlyFn("oracle-adapter", "resolve-delta", [
        Cl.stringAscii("DELTA-INVALID-LAP"),
        Cl.uint(1),
        Cl.uint(99),
      ], DEPLOYER);
      expect(result).toBeErr(ERR_LAP_INVALID);
    });

    it("should reject resolve-delta for non-existent race", async () => {
      const { result } = await simnet.callReadOnlyFn("oracle-adapter", "resolve-delta", [
        Cl.stringAscii("NON-EXISTENT-DELTA"),
        Cl.uint(1),
        Cl.uint(2),
      ], DEPLOYER);
      expect(result).toBeErr(ERR_NO_RESULTS);
    });
  });

  describe("resolve-winner (permissionless read)", () => {
    it("should reject resolve-winner on non-finalized race", async () => {
      const { result } = await simnet.callReadOnlyFn("oracle-adapter", "resolve-winner", [
        Cl.stringAscii("WINNER-NO-FINAL"),
      ], DEPLOYER);
      expect(result.type).toBe("err");
    });

    it("should reject resolve-winner for non-existent race", async () => {
      const { result } = await simnet.callReadOnlyFn("oracle-adapter", "resolve-winner", [
        Cl.stringAscii("WINNER-NON-EXISTENT"),
      ], DEPLOYER);
      expect(result).toBeErr(ERR_NO_RESULTS);
    });
  });

  describe("resolve-fast-driver (permissionless read)", () => {
    it("should reject resolve-fast-driver on non-finalized race", async () => {
      await simnet.callPublicFn("oracle-adapter", "submit-fast-driver", [
        Cl.stringAscii("FAST-NO-FINAL"),
        Cl.bufferFromHex(driverHashHex(1)),
        Cl.stringAscii("VER"),
        Cl.uint(75000),
      ], DEPLOYER);
      await simnet.callPublicFn("oracle-adapter", "submit-race-data", [
        Cl.stringAscii("FAST-NO-FINAL"),
        Cl.list([makeLap(1, 80000, true)]),
      ], DEPLOYER);

      const { result } = await simnet.callReadOnlyFn("oracle-adapter", "resolve-fast-driver", [
        Cl.stringAscii("FAST-NO-FINAL"),
      ], DEPLOYER);
      expect(result).toBeErr(ERR_RACE_NOT_FINALIZED);
    });

    it("should reject resolve-fast-driver for non-existent race", async () => {
      const { result } = await simnet.callReadOnlyFn("oracle-adapter", "resolve-fast-driver", [
        Cl.stringAscii("FAST-NON-EXISTENT"),
      ], DEPLOYER);
      expect(result).toBeErr(ERR_NO_RESULTS);
    });
  });

  describe("resolve-constructor (permissionless read)", () => {
    it("should reject resolve-constructor on non-finalized race", async () => {
      const { result } = await simnet.callReadOnlyFn("oracle-adapter", "resolve-constructor", [
        Cl.stringAscii("CONST-NO-FINAL"),
      ], DEPLOYER);
      expect(result).toBeErr(ERR_NO_RESULTS);
    });
  });

  describe("get-lap-time", () => {
    it("should return ok with 0 for non-existent lap", async () => {
      const { result } = await simnet.callReadOnlyFn("oracle-adapter", "get-lap-time", [
        Cl.stringAscii("GET-LAP-NON-EXISTENT"),
        Cl.uint(1),
      ], DEPLOYER);
      expect(result.type).toBe("ok");
      expect(result.value.value).toBe(0n);
    });
  });

  describe("get-driver-lap-time", () => {
    it("should return ok with zero match for non-existent lap", async () => {
      const { result } = await simnet.callReadOnlyFn("oracle-adapter", "get-driver-lap-time", [
        Cl.stringAscii("GET-DRIVER-NON-EXISTENT"),
        Cl.uint(1),
        Cl.bufferFromHex(driverHashHex(1)),
      ], DEPLOYER);
      expect(result.type).toBe("ok");
      expect(result.value.value.matches.type).toBe("false");
    });
  });

  describe("is-race-finalized", () => {
    it("should return false for non-existent race", async () => {
      const { result } = await simnet.callReadOnlyFn("oracle-adapter", "is-race-finalized", [
        Cl.stringAscii("NON-EXISTENT-FINALIZED-CHECK"),
      ], DEPLOYER);
      expect(result).toBeBool(false);
    });
  });
});
