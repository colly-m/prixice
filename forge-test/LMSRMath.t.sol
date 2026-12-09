// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "forge-std/Test.sol";
import { LMSRMath } from "../src/amm/LMSRMath.sol";

/// @notice Test vectors below were computed independently in Python
///         (double-precision float, not Solidity/PRBMath) as a reference
///         model — see the reasoning trace this file accompanies. Run this
///         BEFORE trusting the library with real funds: it exists to catch
///         any mismatch between the intended math and what PRBMath's actual
///         exp()/ln() produce (rounding, domain limits, API differences
///         across PRBMath versions), none of which could be verified in the
///         sandbox this code was originally drafted in.
contract LMSRMathTest is Test {
    // b = 100 (scaled 1e18), 2 outcomes: [FASTER, SLOWER]
    uint256 constant B = 100e18;

    // Allow tiny relative error between Python's float64 and Solidity's
    // fixed-point exp/ln (both are approximations of a transcendental
    // function, just via different methods).
    uint256 constant REL_TOLERANCE_BPS = 1; // 0.01%

    function _assertApprox(uint256 actual, uint256 expected, string memory label) internal {
        uint256 diff = actual > expected ? actual - expected : expected - actual;
        uint256 maxDiff = (expected * REL_TOLERANCE_BPS) / 1e4;
        assertLe(diff, maxDiff, label);
    }

    function test_InitialCost_IsB_LnN() public {
        uint256[] memory q = new uint256[](2);
        q[0] = 0; q[1] = 0;
        uint256 c = LMSRMath.costFunction(q, B);
        // Python: b * ln(2) with b=100 -> 69.31471805599453
        _assertApprox(c, 69314718055994531840, "C(0,0)");
    }

    function test_InitialPrice_IsExactlyOneOverN_NotHardcoded() public {
        uint256[] memory q = new uint256[](2);
        q[0] = 0; q[1] = 0;
        uint256 p0 = LMSRMath.price(q, B, 0);
        uint256 p1 = LMSRMath.price(q, B, 1);
        _assertApprox(p0, 0.5e18, "price0 at q=0");
        _assertApprox(p1, 0.5e18, "price1 at q=0");
        assertEq(p0 + p1, 1e18); // must sum to exactly 100%, unlike the prior draft
    }

    function test_PriceIsContinuous_NoCliffAtOrigin() public {
        // This is the specific bug that broke the previous LMSRMath: price
        // jumped from 50 to 99 the instant q moved off zero. Assert the
        // opposite: a tiny trade produces a tiny price move.
        uint256[] memory q0 = new uint256[](2);
        q0[0] = 0; q0[1] = 0;

        uint256[] memory q1 = new uint256[](2);
        q1[0] = 1e12; q1[1] = 0; // a genuinely tiny amount of shares

        uint256 p_before = LMSRMath.price(q0, B, 0);
        uint256 p_after = LMSRMath.price(q1, B, 0);

        uint256 move = p_after > p_before ? p_after - p_before : p_before - p_after;
        assertLt(move, 1e10, "price must not cliff on an infinitesimal trade");
    }

    function test_BuyCost_Trade1() public {
        // buy 40 shares of outcome 0 from q=[0,0]
        uint256[] memory q = new uint256[](2);
        q[0] = 0; q[1] = 0;
        uint256 cost = LMSRMath.costOfTrade(q, B, 0, 40e18, true);
        // Python: 21.986807184000725
        _assertApprox(cost, 21986807184000724992, "buy cost trade1");
    }

    function test_PriceAfterTrade1() public {
        uint256[] memory q = new uint256[](2);
        q[0] = 40e18; q[1] = 0;
        uint256 p0 = LMSRMath.price(q, B, 0);
        // Python: 0.598687660112452
        _assertApprox(p0, 598687660112451968, "price after trade1");
    }

    function test_SolvencyInvariant_AfterSequenceOfTrades() public {
        // Mirrors the exact 3-trade sequence verified in Python: buy 40 of
        // outcome0, buy 15 of outcome1, sell 10 of outcome0. Assert that
        // subsidy + net collected >= max(q) throughout — the actual
        // property that makes this contract solvent no matter which
        // outcome resolves.
        uint256[] memory q = new uint256[](2);
        q[0] = 0; q[1] = 0;
        uint256 subsidy = LMSRMath.maxSubsidy(2, B);
        int256 collected = 0;

        uint256 c1 = LMSRMath.costOfTrade(q, B, 0, 40e18, true);
        q[0] += 40e18; collected += int256(c1);

        uint256 c2 = LMSRMath.costOfTrade(q, B, 1, 15e18, true);
        q[1] += 15e18; collected += int256(c2);

        uint256 p3 = LMSRMath.costOfTrade(q, B, 0, 10e18, false);
        q[0] -= 10e18; collected -= int256(p3);

        int256 collateral = int256(subsidy) + collected;
        uint256 maxQ = q[0] > q[1] ? q[0] : q[1];

        assertGe(collateral, int256(maxQ), "collateral must always cover worst-case payout");

        // Python reference: collateral ~= 92.0957, maxQ = 30
        _assertApprox(uint256(collateral), 92095704778953211904, "final collateral");
        assertEq(maxQ, 30e18, "final max q");
    }
}
