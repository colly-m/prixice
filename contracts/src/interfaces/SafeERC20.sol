// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "./IERC20.sol";

library SafeERC20 {
    function safeTransfer(IERC20 token, address to, uint256 amount) internal {
        require(token.transfer(to, amount), "SafeERC20: transfer fails");
    }

    function safeTransferFrom(IERC20 token, address from, address to, uint256 amount) internal {
        require(token.transferFrom(from, to, amount), "SafeERC20: transferFrom fails");
    }

    function safeApprove(IERC20 token, address spender, uint256 amount) internal {
        require(token.approve(spender, amount), "SafeERC20: approve fails");
    }
}