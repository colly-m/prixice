// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "./DeltaMarket.sol";
import "../interfaces/Ownable.sol";

contract LapGridFactory is Ownable {
    address public usdc;
    uint256 public b;
    uint256 public feeBasisPoints;
    address public feeRecipient;
    address public resolver;
    uint256 public resolutionTime;

    struct Race {
        string raceId;
        uint256 totalLaps;
        uint256[] marketIndices;
        bool finalized;
    }

    mapping(string => Race) public races;
    mapping(uint256 => address) public marketIndexToAddress;
    uint256 public nextMarketIndex = 1;

    event RaceCreated(string indexed raceId, uint256 totalLaps, address[] marketAddresses);
    event MarketCreated(uint256 indexed marketIndex, string raceId, uint256 refLap, uint256 tgtLap);
    event ParamsUpdated(uint256 b, uint256 fee, address resolver);

    modifier onlyResolverOrAdmin() {
        require(msg.sender == resolver || msg.sender == owner, "LapGridFactory: unauthorized");
        _;
    }

    constructor(
        address _usdc,
        uint256 _b,
        uint256 _feeBasisPoints,
        address _feeRecipient
    ) {
        usdc = _usdc;
        b = _b;
        feeBasisPoints = _feeBasisPoints;
        feeRecipient = _feeRecipient;
    }

    function setResolver(address _resolver) external onlyOwner {
        resolver = _resolver;
    }

    function setResolutionTime(uint256 _resolutionTime) external onlyResolverOrAdmin {
        resolutionTime = _resolutionTime;
    }

    function updateParams(
        uint256 _b,
        uint256 _feeBasisPoints,
        address _feeRecipient
    ) external onlyOwner {
        b = _b;
        feeBasisPoints = _feeBasisPoints;
        feeRecipient = _feeRecipient;
        emit ParamsUpdated(_b, _feeBasisPoints, resolver);
    }

    function createRaceMarkets(string calldata raceId, uint256 totalLaps, string calldata uri)
        external
        returns (address[] memory markets)
    {
        require(totalLaps >= 2, "LapGridFactory: need at least 2 laps");
        require(races[raceId].totalLaps == 0, "LapGridFactory: race already exists");

        Race storage race = races[raceId];
        race.raceId = raceId;
        race.totalLaps = totalLaps;
        race.finalized = false;

        markets = new address[](totalLaps - 1);

        for (uint256 i = 1; i <= totalLaps - 1; i++) {
            address market = deployMarket(raceId, i, i + 1, uri);
            markets[i - 1] = market;
            race.marketIndices.push(i);
            marketIndexToAddress[nextMarketIndex] = market;
            nextMarketIndex++;
            emit MarketCreated(i, raceId, i, i + 1);
        }

        emit RaceCreated(raceId, totalLaps, markets);
    }

    function deployMarket(
        string calldata raceId,
        uint256 refLap,
        uint256 tgtLap,
        string calldata baseUri
    ) internal returns (address) {
        uint256 resTime = resolutionTime > 0 ? resolutionTime : block.timestamp + 1 hours;

        DeltaMarket market = new DeltaMarket(
            usdc,
            raceId,
            refLap,
            tgtLap,
            resTime,
            b,
            feeBasisPoints,
            feeRecipient,
            resolver,
            baseUri
        );

        return address(market);
    }

    function getMarketByMarketIndex(uint256 marketIndex) external view returns (address) {
        return marketIndexToAddress[marketIndex];
    }

    function getMarketsForRace(string calldata raceId) external view returns (address[] memory) {
        Race storage race = races[raceId];
        address[] memory markets = new address[](race.marketIndices.length);
        for (uint256 i = 0; i < race.marketIndices.length; i++) {
            markets[i] = marketIndexToAddress[race.marketIndices[i]];
        }
        return markets;
    }

    function getRaceInfo(string calldata raceId)
        external
        view
        returns (
            string memory raceId2,
            uint256 totalLaps,
            uint256[] memory marketIndices,
            bool finalized
        )
    {
        Race storage race = races[raceId];
        return (race.raceId, race.totalLaps, race.marketIndices, race.finalized);
    }

    function finalizeRace(string calldata raceId) external onlyResolverOrAdmin {
        races[raceId].finalized = true;
    }

    function setResolverOnly(address _resolver) external onlyOwner {
        resolver = _resolver;
    }

    function setResolutionTimeOnly(uint256 _resolutionTime) external onlyOwner {
        resolutionTime = _resolutionTime;
    }
}