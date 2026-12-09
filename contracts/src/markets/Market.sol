// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "../interfaces/IERC20.sol";
import "../interfaces/Ownable.sol";
import "../interfaces/ReentrancyGuard.sol";

contract Market is Ownable, ReentrancyGuard {
    IERC20 public immutable usdc;
    
    string public question;
    string[] public outcomes;
    int256[] public quantities;
    uint256 public B;
    bool public resolved;
    bool public open;
    uint256 public resolutionTime;
    int256 public resolvedWinner;
    
    uint256 public constant BASIS_POINTS = 10000;
    uint256 public protocolFeeBP = 200;
    address public feeRecipient;

    event Trade(uint256 indexed outcomeId, address indexed trader, uint256 quantity, uint256 cost, uint256 fee);
    event MarketResolved(uint256 winningOutcome);
    event FeesWithdrawn(address indexed recipient, uint256 amount);

    struct HolderPosition {
        int256 fasterShares;
        int256 slowerShares;
    }
    
    mapping(address => HolderPosition) public holderPositions;

    modifier marketOpen() {
        require(open, "Market closed");
        require(!resolved, "Market resolved");
        _;
    }

    constructor(
        address _usdc,
        string memory _question,
        string[] memory _outcomes,
        uint256 _resolutionTime,
        uint256 _B,
        uint256 _protocolFeeBP,
        address _feeRecipient
    ) {
        usdc = IERC20(_usdc);
        question = _question;
        outcomes = _outcomes;
        resolutionTime = _resolutionTime;
        B = _B;
        protocolFeeBP = _protocolFeeBP;
        feeRecipient = _feeRecipient;
        open = true;
        resolved = false;
        
        quantities = new int256[](_outcomes.length);
        for (uint256 i = 0; i < _outcomes.length; i++) {
            quantities[i] = 0;
        }
    }

    function buy(uint256 outcomeId, uint256 usdcAmount) external nonReentrant marketOpen {
        require(outcomeId < outcomes.length, "Invalid outcome");
        require(usdcAmount > 0, "Invalid amount");

        uint256 fee = (usdcAmount * protocolFeeBP) / BASIS_POINTS;
        uint256 netAmount = usdcAmount - fee;

        usdc.transferFrom(msg.sender, address(this), usdcAmount);
        if (fee > 0 && feeRecipient != address(0)) {
            usdc.transfer(feeRecipient, fee);
        }

        quantities[outcomeId] += int256(netAmount);
        if (outcomes.length == 2) {
            if (outcomeId == 0) {
                holderPositions[msg.sender].fasterShares += int256(netAmount);
            } else {
                holderPositions[msg.sender].slowerShares += int256(netAmount);
            }
        }
        emit Trade(outcomeId, msg.sender, netAmount, usdcAmount, fee);
    }

    function sell(uint256 outcomeId, uint256 usdcAmount) external nonReentrant marketOpen {
        require(outcomeId < outcomes.length, "Invalid outcome");
        require(uint256(quantities[outcomeId]) >= usdcAmount, "No position");

        quantities[outcomeId] -= int256(usdcAmount);
        
        if (outcomes.length == 2) {
            if (outcomeId == 0) {
                holderPositions[msg.sender].fasterShares -= int256(usdcAmount);
            } else {
                holderPositions[msg.sender].slowerShares -= int256(usdcAmount);
            }
        }
        
        usdc.transfer(msg.sender, usdcAmount);
        emit Trade(outcomeId, msg.sender, usdcAmount, 0, 0);
    }

    function getPrice(uint256 outcomeId) external view returns (uint256) {
        require(outcomeId < outcomes.length, "Invalid outcome");
        if (quantities[outcomeId] == 0 && quantities[1 - outcomeId] == 0) {
            return 50000000000000000;
        }
        return uint256((uint256(1e18) / uint256(outcomes.length)) + uint256(quantities[outcomeId]));
    }

    function resolve(uint256 winningOutcome) external onlyOwner {
        require(!resolved, "Already resolved");
        require(block.timestamp >= resolutionTime, "Too early");
        require(winningOutcome < outcomes.length, "Invalid outcome");
        
        resolved = true;
        open = false;
        resolvedWinner = int256(int256(winningOutcome));
        emit MarketResolved(winningOutcome);
    }

    function getQuantities() external view returns (int256[] memory) {
        return quantities;
    }

    function getOutcomeNames() external view returns (string[] memory) {
        return outcomes;
    }
}