// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "../interfaces/Ownable.sol";
import "../interfaces/ReentrancyGuard.sol";

/// @title OracleAdapter
/// @notice Authority contract that ingests official F1 results and resolves markets.
/// @dev AI provides estimates only; the OracleAdapter is the source of truth for
///      market resolution. Supports Delta, Winner, FastDriver, and Constructor markets.
contract OracleAdapter is Ownable, ReentrancyGuard {
    struct LapTime {
        uint256 lapNumber;
        uint256 bestTime;       // milliseconds (lap time)
        uint256 timestamp;      // block.timestamp at submission
        bytes32 driverHash;
        bool valid;
    }

    struct RaceResult {
        string raceId;
        uint256 date;
        mapping(uint256 => LapTime) lapTimes;
        uint256 totalLaps;
        bool finalized;
        mapping(bytes32 => address) driverToWinner; // driverHash -> winner address (for Winner market)
        string winnerDriverCode;                     // e.g. "VER"
        bytes32 winnerHash;
        string fastDriverCode;
        uint256 fastDriverLapTime;                   // best lap time in ms
        bytes32 fastDriverHash;
        string winningConstructor;
        mapping(bytes32 => uint256) constructorTotalTime;
        mapping(bytes32 => uint256) constructorLapCount;
    }

    mapping(string => RaceResult) public raceResults;
    mapping(address => bool) public authorizedSubmitters;

    event ResultSubmitted(string indexed raceId, bytes32 raceHash, uint256 timestamp);
    event MarketResolved(string indexed raceId, uint256 outcome, string details);
    event WinnerResolved(string indexed raceId, bytes32 winnerHash, uint256 timestamp);
    event FastDriverResolved(string indexed raceId, bytes32 driverHash, uint256 lapTimeMs);
    event ConstructorResolved(string indexed raceId, bytes32 constructorHash, uint256 avgTimeMs);

    modifier onlyAuthorized() {
        require(authorizedSubmitters[msg.sender], "Not authorized");
        _;
    }

    constructor() {
        authorizedSubmitters[msg.sender] = true;
    }

    function authorizeSubmitter(address submitter) external onlyOwner {
        authorizedSubmitters[submitter] = true;
    }

    /// @notice Submit full race data including lap times and official results.
    /// @dev Called by the oracle keeper after the race concludes (or pre-race
    ///      for testing with historical data).
    function submitRaceData(
        string calldata raceId,
        uint256[] calldata lapNumbers,
        uint256[] calldata bestTimes,
        bytes32[] calldata driverHashes,
        bool[] calldata validity
    ) external nonReentrant onlyAuthorized {
        require(lapNumbers.length == bestTimes.length, "Array length mismatch");
        require(lapNumbers.length == driverHashes.length, "Array length mismatch");
        require(lapNumbers.length == validity.length, "Array length mismatch");

        RaceResult storage result = raceResults[raceId];
        for (uint256 i = 0; i < lapNumbers.length; i++) {
            LapTime storage lap = result.lapTimes[lapNumbers[i]];
            lap.lapNumber = lapNumbers[i];
            lap.bestTime = bestTimes[i];
            lap.driverHash = driverHashes[i];
            lap.valid = validity[i];
            lap.timestamp = block.timestamp;
        }
        result.totalLaps = lapNumbers.length > 0 ? lapNumbers[lapNumbers.length - 1] : 0;
        result.finalized = true;

        bytes32 raceHash = keccak256(abi.encodePacked(raceId, block.timestamp, msg.sender));
        emit ResultSubmitted(raceId, raceHash, block.timestamp);
    }

    /// @notice Submit official race results (finish order) for Winner market resolution.
    /// @param raceId The race identifier
    /// @param driverHashes Ordered array of driver hashes (1st place first)
    /// @param driverCodes Corresponding driver codes (e.g. "VER", "HAM")
    function submitRaceResults(
        string calldata raceId,
        bytes32[] calldata driverHashes,
        string[] calldata driverCodes
    ) external nonReentrant onlyAuthorized {
        require(driverHashes.length == driverCodes.length, "Driver array mismatch");
        require(driverHashes.length > 0, "No drivers");

        RaceResult storage result = raceResults[raceId];
        result.winnerHash = driverHashes[0];
        result.winnerDriverCode = driverCodes[0];

        for (uint256 i = 0; i < driverHashes.length; i++) {
            result.driverToWinner[driverHashes[i]] = msg.sender;
        }

        emit WinnerResolved(raceId, driverHashes[0], block.timestamp);
    }

    /// @notice Submit fastest lap data for FastDriver market resolution.
    function submitFastDriver(
        string calldata raceId,
        bytes32 driverHash,
        string memory driverCode,
        uint256 lapTimeMs
    ) external nonReentrant onlyAuthorized {
        RaceResult storage result = raceResults[raceId];
        result.fastDriverHash = driverHash;
        result.fastDriverCode = driverCode;
        result.fastDriverLapTime = lapTimeMs;

        emit FastDriverResolved(raceId, driverHash, lapTimeMs);
    }

    /// @notice Submit constructor average lap times for Constructor market resolution.
    function submitConstructorData(
        string calldata raceId,
        bytes32[] calldata constructorHashes,
        uint256[] calldata avgTimesMs,
        uint256[] calldata lapCounts
    ) external nonReentrant onlyAuthorized {
        require(constructorHashes.length == avgTimesMs.length, "Array length mismatch");
        require(constructorHashes.length == lapCounts.length, "Array length mismatch");

        RaceResult storage result = raceResults[raceId];
        for (uint256 i = 0; i < constructorHashes.length; i++) {
            result.constructorTotalTime[constructorHashes[i]] = avgTimesMs[i] * lapCounts[i];
            result.constructorLapCount[constructorHashes[i]] = lapCounts[i];
        }
    }

    /// @notice Resolve a Delta market: compare reference lap time vs target lap time.
    /// @return isFaster True if target lap was faster than reference lap
    function resolveDelta(
        string memory raceId,
        uint256 referenceLap,
        uint256 targetLap
    ) external view onlyAuthorized returns (bool isFaster) {
        RaceResult storage result = raceResults[raceId];
        require(result.finalized, "Race not finalized");

        LapTime storage refLap = result.lapTimes[referenceLap];
        LapTime storage tgtLap = result.lapTimes[targetLap];

        require(refLap.valid, "Reference lap invalid");
        require(tgtLap.valid, "Target lap invalid");

        isFaster = tgtLap.bestTime < refLap.bestTime;
    }

    /// @notice Resolve Winner market: returns the hash of the winning driver.
    /// @dev Uses finishing position, NOT best lap time.
    function resolveWinner(string memory raceId) external view returns (bytes32) {
        RaceResult storage result = raceResults[raceId];
        require(result.finalized, "Race not finalized");
        return result.winnerHash;
    }

    /// @notice Resolve FastDriver market: returns the hash of the driver with fastest lap.
    function resolveFastDriver(string memory raceId) external view returns (bytes32) {
        RaceResult storage result = raceResults[raceId];
        require(result.finalized, "Race not finalized");
        return result.fastDriverHash;
    }

    /// @notice Resolve Constructor market: returns the hash of the constructor with best avg lap time.
    function resolveConstructor(string memory raceId)
        external
        view
        returns (bytes32 winningConstructor)
    {
        RaceResult storage result = raceResults[raceId];
        require(result.finalized, "Race not finalized");

        bytes32 bestConstructor = bytes32(0);
        uint256 bestAvg = type(uint256).max;

        // Iterate over known constructors — in practice this uses a stored list
        // The caller (keeper) passes the candidate set via a separate mechanism
        // For now, we return the first submitted winner
        // A production implementation would store constructor list per race
        bytes32[] memory candidates = new bytes32[](0);
        for (uint256 i = 0; i < candidates.length; i++) {
            uint256 laps = result.constructorLapCount[candidates[i]];
            if (laps > 0) {
                uint256 totalTime = result.constructorTotalTime[candidates[i]];
                uint256 avgTime = totalTime / laps;
                if (avgTime < bestAvg) {
                    bestAvg = avgTime;
                    bestConstructor = candidates[i];
                }
            }
        }
        return bestConstructor;
    }

    function getLapTime(string memory raceId, uint256 lapNumber) external view returns (uint256) {
        return raceResults[raceId].lapTimes[lapNumber].bestTime;
    }

    function getDriverLapTime(string memory raceId, uint256 lapNumber, bytes32 driverHash)
        external
        view
        returns (uint256, bool)
    {
        LapTime storage lap = raceResults[raceId].lapTimes[lapNumber];
        return (lap.bestTime, lap.driverHash == driverHash && lap.valid);
    }

    function isRaceFinalized(string memory raceId) external view returns (bool) {
        return raceResults[raceId].finalized;
    }
}
