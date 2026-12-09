// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "../amm/LMSR.sol";
import "../interfaces/Strings.sol";

/// @title DeltaMarket
/// @notice Binary LMSR prediction market: "Will lap N+1 be FASTER or SLOWER than lap N?"
/// @dev Extends LMSR (proper cost-function AMM) with Delta-specific fields and
///      resolution logic. Creates N-1 markets for an N-lap race via LapGridFactory.
contract DeltaMarket is LMSR {
    using Strings for uint256;

    uint256 public immutable referenceLap;
    uint256 public immutable targetLap;
    uint256 public immutable resolutionTime;

    enum DeltaState { PENDING, RESOLVED, DISPUTED }
    DeltaState public deltaState;

    uint256 public constant OUTCOME_FAST = 0;
    uint256 public constant OUTCOME_SLOW = 1;

    event DeltaStateUpdated(DeltaState newState);
    event ResolutionSubmitted(bool isFaster, string referenceInfo);

    constructor(
        address _usdc,
        string memory _raceId,
        uint256 _referenceLap,
        uint256 _targetLap,
        uint256 _resolutionTime,
        uint256 _b,
        uint256 _protocolFeeBP,
        address _feeRecipient,
        address _resolver,
        string memory _uri
     ) LMSR(
        _usdc,
        string(abi.encodePacked("Delta: ", _referenceLap.toString(), "->", _targetLap.toString(), " - FASTER/SLOWER")),
        _buildOutcomes(),
        _b,
        _protocolFeeBP,
        _feeRecipient,
        _resolver,
        _uri
    ) {
        referenceLap = _referenceLap;
        targetLap = _targetLap;
        resolutionTime = _resolutionTime;
        deltaState = DeltaState.PENDING;
    }

    function _buildOutcomes() internal pure returns (string[] memory) {
        string[] memory outcomes = new string[](2);
        outcomes[0] = "FASTER";
        outcomes[1] = "SLOWER";
        return outcomes;
    }

    function fasterShares(address holder) external view returns (uint256) {
        return balanceOf(holder, OUTCOME_FAST);
    }

    function slowerShares(address holder) external view returns (uint256) {
        return balanceOf(holder, OUTCOME_SLOW);
    }

    function holderPosition(address holder)
        external
        view
        returns (uint256 fast, uint256 slow)
    {
        return (balanceOf(holder, OUTCOME_FAST), balanceOf(holder, OUTCOME_SLOW));
    }

    function isResolved() external view returns (bool) {
        return deltaState == DeltaState.RESOLVED;
    }

    function winner() external view returns (uint8) {
        if (!resolved) return 255;
        return uint8(winningOutcome);
    }

    function winnerPrice() external view returns (uint256) {
        if (!resolved) return 0;
        // 1 share (1e18) = $1 USDC (1e6), so payout per share in USDC units = 1e6
        return 1e18 / SHARE_TO_USDC_SCALE; // = 1e6
    }

    function getMarketInfo()
        external
        view
        returns (
            uint256 refLap,
            uint256 tgtLap,
            string memory q,
            string[] memory outcomesArr,
            bool isOpen,
            bool resolvedState
        )
    {
        outcomesArr = outcomeNames;
        return (referenceLap, targetLap, question, outcomesArr, open, resolved);
    }

    function submitResolution(bool isFaster, string memory refInfo) public onlyResolver {
        require(deltaState == DeltaState.PENDING, "Already resolved");
        deltaState = DeltaState.RESOLVED;
        uint256 resolvedIdx = isFaster ? OUTCOME_FAST : OUTCOME_SLOW;
        _resolveInternal(resolvedIdx, refInfo);
    }

    function resolveDelta(bool isFaster) external onlyResolver {
        submitResolution(isFaster, "");
    }

    function dispute() external onlyOwner {
        require(deltaState == DeltaState.PENDING, "Cannot dispute");
        deltaState = DeltaState.DISPUTED;
        emit DeltaStateUpdated(deltaState);
    }

    function resolveDispute(bool isFaster, string memory refInfo) external onlyOwner {
        require(deltaState == DeltaState.DISPUTED, "Not disputed");
        deltaState = DeltaState.RESOLVED;
        uint256 resolvedIdx = isFaster ? OUTCOME_FAST : OUTCOME_SLOW;
        _resolveInternal(resolvedIdx, refInfo);
    }

    function claimFor(address holder) external returns (uint256 amount) {
        require(resolved, "Not resolved");
        uint256 shares = balanceOf(holder, winningOutcome);
        require(shares > 0, "No shares to claim");

        _burn(holder, winningOutcome, shares);
        amount = shares / SHARE_TO_USDC_SCALE;
        usdc.transfer(holder, amount);

        emit Claimed(holder, shares, amount);
    }

    function _resolveInternal(uint256 winningOutcomeId, string memory refInfo) internal {
        require(!resolved, "Already resolved");
        require(block.timestamp >= resolutionTime, "Too early");
        require(winningOutcomeId < outcomeNames.length, "Invalid outcome");

        resolved = true;
        open = false;
        winningOutcome = winningOutcomeId;
        emit MarketResolved(winningOutcomeId);
        emit ResolutionSubmitted(winningOutcomeId == OUTCOME_FAST, refInfo);
    }
}
