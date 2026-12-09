// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "../interfaces/IERC20.sol";
import "../interfaces/SafeERC20.sol";
import "../interfaces/Ownable.sol";
import "../interfaces/ReentrancyGuard.sol";

interface IOptimisticOracleV3Dispute {
    function disputeAssertion(bytes32 assertionId, address disputer) external;
    function getMinimumBond(address currency) external view returns (uint256);
}

contract Dispute is Ownable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    IOptimisticOracleV3Dispute public immutable oo;
    IERC20 public immutable usdc;
    address public oracleAdapter;

    struct DisputeInfo {
        bytes32 assertionId;
        address challenger;
        uint256 bondAmount;
        string reason;
        uint256 timestamp;
    }

    mapping(bytes32 => DisputeInfo) public disputes;

    event ChallengeRaised(bytes32 indexed assertionId, address indexed challenger, uint256 bondAmount, string reason);

    constructor(address _oo, address _usdc, address _oracleAdapter) {
        require(_oo != address(0) && _usdc != address(0), "Dispute: Invalid address");
        oo = IOptimisticOracleV3Dispute(_oo);
        usdc = IERC20(_usdc);
        oracleAdapter = _oracleAdapter;
        _transferOwnership(msg.sender);
    }

    function challengeAssertion(bytes32 assertionId, string calldata reason) external nonReentrant {
        uint256 requiredBond = oo.getMinimumBond(address(usdc));
        
        usdc.safeTransferFrom(msg.sender, address(this), requiredBond);
        usdc.safeApprove(address(oo), requiredBond);

        oo.disputeAssertion(assertionId, msg.sender);

        disputes[assertionId] = DisputeInfo({
            assertionId: assertionId,
            challenger: msg.sender,
            bondAmount: requiredBond,
            reason: reason,
            timestamp: block.timestamp
        });

        emit ChallengeRaised(assertionId, msg.sender, requiredBond, reason);
    }
}