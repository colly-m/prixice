// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IUSDC {
    function transfer(address to, uint256 amount) external returns (bool);
}

interface ILapGridFactory {
    function getRaceInfo(string calldata raceId)
        external
        view
        returns (
            string memory raceId2,
            uint256 totalLaps,
            uint256[] memory marketIndices,
            bool finalized
        );

    function marketIndexToAddress(uint256 marketIndex) external view returns (address);
}

interface IDeltaMarket {
    function fasterShares(address holder) external view returns (uint256);
    function slowerShares(address holder) external view returns (uint256);
    function referenceLap() external view returns (uint256);
    function targetLap() external view returns (uint256);
    function isResolved() external view returns (bool);
    function winner() external view returns (uint8);
    function winnerPrice() external view returns (uint256);
    function claimFor(address holder) external returns (uint256);
}

contract PositionAggregator {
    address public immutable factory;
    address public immutable usdc;

    struct AggregatedPosition {
        address market;
        uint256 refLap;
        uint256 tgtLap;
        uint256 fasterShares;
        uint256 slowerShares;
        uint256 totalValueUsdc;
    }

    struct RacePositionSnapshot {
        string raceId;
        address holder;
        AggregatedPosition[] markets;
        uint256 totalFasterShares;
        uint256 totalSlowerShares;
        uint256 totalValueUsdc;
    }

    event PositionAggregated(
        string indexed raceId,
        address indexed holder,
        uint256 totalMarkets,
        uint256 totalValue
    );

    event ClaimProcessed(
        string indexed raceId,
        address indexed holder,
        uint256 marketIndex,
        uint256 claimedAmount
    );

    constructor(address _factory, address _usdc) {
        factory = _factory;
        usdc = _usdc;
    }

    function getPosition(string calldata raceId, address holder)
         external
        returns (RacePositionSnapshot memory snapshot)
    {
        (string memory raceId2, , uint256[] memory marketIndices, ) = ILapGridFactory(factory).getRaceInfo(raceId);
        require(marketIndices.length > 0, "PositionAggregator: race not found");

        AggregatedPosition[] memory markets = new AggregatedPosition[](marketIndices.length);
        uint256 totalFaster = 0;
        uint256 totalSlower = 0;
        uint256 totalValue = 0;

        for (uint256 i = 0; i < marketIndices.length; i++) {
            address marketAddr = ILapGridFactory(factory).marketIndexToAddress(marketIndices[i]);
            IDeltaMarket delta = IDeltaMarket(marketAddr);

            uint256 faster = delta.fasterShares(holder);
            uint256 slower = delta.slowerShares(holder);

            uint256 value = 0;
            if (delta.isResolved()) {
                uint256 wp = delta.winnerPrice();
                if (delta.winner() == 0) {
                    value = (faster * wp) / 1e18; // shares(18-dec) * price(18-dec) / 1e18 = USDC(6-dec)
                } else if (delta.winner() == 1) {
                    value = (slower * wp) / 1e18;
                }
            }

            AggregatedPosition memory aggPos = AggregatedPosition({
                market: marketAddr,
                refLap: delta.referenceLap(),
                tgtLap: delta.targetLap(),
                fasterShares: faster,
                slowerShares: slower,
                totalValueUsdc: value
            });

            markets[i] = aggPos;
            totalFaster += faster;
            totalSlower += slower;
            totalValue += value;
        }

        snapshot = RacePositionSnapshot({
            raceId: raceId,
            holder: holder,
            markets: markets,
            totalFasterShares: totalFaster,
            totalSlowerShares: totalSlower,
            totalValueUsdc: totalValue
        });

        emit PositionAggregated(raceId, holder, markets.length, totalValue);
    }

    function getTotalValue(string calldata raceId, address holder) external view returns (uint256) {
        (, , uint256[] memory marketIndices, ) = ILapGridFactory(factory).getRaceInfo(raceId);
        require(marketIndices.length > 0, "PositionAggregator: race not found");

        uint256 totalValue = 0;

        for (uint256 i = 0; i < marketIndices.length; i++) {
            address marketAddr = ILapGridFactory(factory).marketIndexToAddress(marketIndices[i]);
            IDeltaMarket delta = IDeltaMarket(marketAddr);

            if (delta.isResolved()) {
                uint256 wp = delta.winnerPrice();
                if (delta.winner() == 0) {
                    totalValue += (delta.fasterShares(holder) * wp) / 1e18;
                } else if (delta.winner() == 1) {
                    totalValue += (delta.slowerShares(holder) * wp) / 1e18;
                }
            }
        }

        return totalValue;
    }

    function batchClaim(string calldata raceId, address holder) external returns (uint256[] memory results) {
        (, , uint256[] memory marketIndices, ) = ILapGridFactory(factory).getRaceInfo(raceId);
        results = new uint256[](marketIndices.length);

        for (uint256 i = 0; i < marketIndices.length; i++) {
            address marketAddr = ILapGridFactory(factory).marketIndexToAddress(marketIndices[i]);
            results[i] = IDeltaMarket(marketAddr).claimFor(holder);
            emit ClaimProcessed(raceId, holder, marketIndices[i], results[i]);
        }
    }
}