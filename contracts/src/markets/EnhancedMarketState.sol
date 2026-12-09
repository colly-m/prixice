// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "../interfaces/IERC20.sol";
import "../interfaces/Ownable.sol";

interface IUSDC {
    function transfer(address to, uint256 amount) external returns (bool);
}

interface IDeltaMarket {
    function claimFor(address holder) external returns (uint256);
    function referenceLap() external view returns (uint256);
    function targetLap() external view returns (uint256);
    function isResolved() external view returns (bool);
    function winner() external view returns (uint8);
    function fasterShares(address holder) external view returns (uint256);
    function slowerShares(address holder) external view returns (uint256);
}

contract EnhancedMarketState is Ownable {
    enum MarketStatus {
        ACTIVE,
        RESOLVED,
        CLAIMABLE,
        PAUSED,
        INVALIDATED
    }

    struct MarketState {
        MarketStatus status;
        uint8 winningOutcome;
        uint256 resolutionTimestamp;
        uint256 claimsPaid;
    }

    mapping(address => MarketState) public marketStates;

    address public immutable usdc;
    address public immutable feeRecipient;
    uint256 public constant VERIFICATION_DELAY_BLOCKS = 12;

    event StatusChanged(address indexed market, MarketStatus oldStatus, MarketStatus newStatus);
    event ResolutionSet(address indexed market, uint8 winner, uint256 timestamp);
    event FullClaimProcessed(address indexed market, address indexed holder, uint256 total);
    event MarketPaused(address indexed market, string reason);

    modifier onlyOwnerOrAdmin() {
        require(msg.sender == owner || msg.sender == feeRecipient, "EnhancedMarketState: unauthorized");
        _;
    }

    modifier marketActive(address market) {
        require(marketStates[market].status == MarketStatus.ACTIVE, "EnhancedMarketState: market not active");
        _;
    }

    modifier canClaim(address market) {
        require(
            marketStates[market].status == MarketStatus.RESOLVED || marketStates[market].status == MarketStatus.CLAIMABLE,
            "EnhancedMarketState: cannot claim in this state"
        );
        _;
    }

    constructor(address _usdc, address _feeRecipient) {
        usdc = _usdc;
        feeRecipient = _feeRecipient;
    }

    function initializeMarket(address market) external onlyOwner {
        require(marketStates[market].status == MarketStatus.ACTIVE, "EnhancedMarketState: already initialized");
        marketStates[market] = MarketState({
            status: MarketStatus.ACTIVE,
            winningOutcome: 0,
            resolutionTimestamp: 0,
            claimsPaid: 0
        });
    }

    function setResolution(address market, uint8 winner) external onlyOwner {
        require(marketStates[market].status == MarketStatus.ACTIVE, "EnhancedMarketState: wrong status");
        
        MarketState storage state = marketStates[market];
        state.status = MarketStatus.RESOLVED;
        state.winningOutcome = winner;
        state.resolutionTimestamp = block.timestamp;
        
        emit ResolutionSet(market, winner, block.timestamp);
    }

    function enableClaims(address market) external onlyOwner {
        MarketState storage state = marketStates[market];
        require(state.status == MarketStatus.RESOLVED, "EnhancedMarketState: not resolved");
        
        if (block.number >= state.resolutionTimestamp + VERIFICATION_DELAY_BLOCKS) {
            state.status = MarketStatus.CLAIMABLE;
            emit StatusChanged(market, MarketStatus.RESOLVED, MarketStatus.CLAIMABLE);
        }
    }

    function _processClaim(address market, address holder) internal {
        require(
            marketStates[market].status == MarketStatus.RESOLVED || marketStates[market].status == MarketStatus.CLAIMABLE,
            "EnhancedMarketState: cannot claim in this state"
        );
        
        IDeltaMarket(market).claimFor(holder);
        
        marketStates[market].claimsPaid += 1;
        emit FullClaimProcessed(market, holder, 0);
    }

    function fullClaim(address market, address holder) external {
        _processClaim(market, holder);
    }

    function batchClaim(address[] calldata markets, address holder) external onlyOwner {
        for (uint256 i = 0; i < markets.length; i++) {
            if (marketStates[markets[i]].status == MarketStatus.CLAIMABLE) {
                _processClaim(markets[i], holder);
            }
        }
    }

    function pauseMarket(address market, string calldata reason) external onlyOwner {
        require(market != address(0), "EnhancedMarketState: zero address");
        MarketState storage state = marketStates[market];
        MarketStatus oldStatus = state.status;
        state.status = MarketStatus.PAUSED;
        emit MarketPaused(market, reason);
        emit StatusChanged(market, oldStatus, MarketStatus.PAUSED);
    }

    function getStatus(address market) external view returns (MarketStatus) {
        return marketStates[market].status;
    }

    function withdraw(address to, uint256 amount) external onlyOwnerOrAdmin {
        IUSDC(usdc).transfer(to, amount);
    }
}