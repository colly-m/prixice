// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { SD59x18, sd, convert } from "@prb/math/src/SD59x18.sol";

/// @title LMSRMath
/// @notice Hanson's Logarithmic Market Scoring Rule cost function for N outcomes.
///
/// @dev DESIGN NOTES (read before touching this file):
///
/// 1. UNITS: every uint256 in this library is an 18-decimal fixed-point
///    number representing SHARES, where 1 share = $1 payout if that
///    outcome resolves true. This is NOT the collateral token's own
///    decimals (USDC is 6). Converting between the two is the calling
///    contract's job, done in exactly ONE place (see LMSR.sol). Keeping
///    that conversion in a single spot is deliberate -- mixing native ETH
///    balance, USDC balance, and raw share counts across different
///    functions was the root cause of several critical bugs in the prior
///    draft of this system.
///
/// 2. COST FUNCTION: C(q) = b * ln( sum_i exp(q_i / b) )
///    - Price of outcome i = exp(q_i/b) / sum_j exp(q_j/b)  (a softmax,
///      always sums to 1 across outcomes, always in (0,1) -- this is what
///      guarantees prices behave as real probabilities, unlike a
///      per-outcome curve that ignores the other outcomes' state).
///    - This requires real exp()/ln(), which is why this library depends
///      on PRBMath (github.com/PaulRBerg/prb-math) rather than
///      approximating with sqrt or other shortcuts. Do not replace this
///      dependency with a hand-rolled exp/ln -- that path is exactly how
///      the previous version of this library ended up broken and
///      discontinuous at q=0.
///]
/// 3. OVERFLOW: exp() of a large positive number blows up fast. Naively
///    computing exp(q_i/b) for every outcome and summing would overflow
///    as soon as any q_i/b exceeds roughly ~130 (SD59x18 exp() domain
///    limit). We use the standard log-sum-exp shift trick instead:
///    subtract max_i(q_i) from every q_i before exponentiating, so every
///    exponent is <= 0 and can never blow up, no matter how much trading
///    volume accumulates.
///
/// 4. SOLVENCY / SUBSIDY: the market operator's worst-case loss on an
///    LMSR market is bounded by b * ln(n) (see maxSubsidy below). The
///    calling contract MUST fund this amount as collateral BEFORE opening
///    the market to trading -- see LMSR.sol's fundAndOpen(). Money
///    collected from traders (buy cost minus sell proceeds, which
///    telescopes to exactly C(q_now) - C(q_initial)) plus that upfront
///    subsidy is provably always enough to cover whichever outcome wins,
///    because C(q) >= max_i(q_i) for all q. This is the actual security
///    property that makes LMSR appropriate for a real-money market -- it
///    does not hold for the ad hoc curves in the prior draft.
library LMSRMath {
    /// @notice C(q) = b * ln( sum_i exp(q_i / b) ), in 18-decimal shares-fixed-point.
    function costFunction(uint256[] memory q, uint256 b) internal pure returns (uint256) {
        require(q.length >= 2, "LMSR: need >=2 outcomes");
        require(b > 0, "LMSR: b must be > 0");

        SD59x18 bFixed = sd(int256(b));

        uint256 maxQ = q[0];
        for (uint256 i = 1; i < q.length; i++) {
            if (q[i] > maxQ) maxQ = q[i];
        }
        SD59x18 maxQFixed = sd(int256(maxQ));

        SD59x18 sumExp = convert(int256(0));
        for (uint256 i = 0; i < q.length; i++) {
            SD59x18 qi = sd(int256(q[i]));
            // shifted <= 0 always, since maxQ is the max -- this is what
            // keeps exp() from ever overflowing.
            SD59x18 shifted = qi.sub(maxQFixed).div(bFixed);
            sumExp = sumExp.add(shifted.exp());
        }

        SD59x18 result = maxQFixed.div(bFixed).add(sumExp.ln()).mul(bFixed);
        int256 raw = SD59x18.unwrap(result);
        require(raw >= 0, "LMSR: negative cost, math error");
        return uint256(raw);
    }

    /// @notice Cost (if isBuy) or proceeds (if !isBuy) of trading `dx` shares
    ///         of outcome `idx`, given current state `q` and liquidity `b`.
    /// @dev Path-independent by construction (cost function property) --
    ///      only the before/after state matters, not the order of trades.
    function costOfTrade(
        uint256[] memory q,
        uint256 b,
        uint256 idx,
        uint256 dx,
        bool isBuy
    ) internal pure returns (uint256) {
        require(idx < q.length, "LMSR: bad outcome index");

        uint256 costBefore = costFunction(q, b);

        uint256[] memory qAfter = new uint256[](q.length);
        for (uint256 i = 0; i < q.length; i++) qAfter[i] = q[i];

        if (isBuy) {
            qAfter[idx] = q[idx] + dx;
            uint256 costAfter = costFunction(qAfter, b);
            return costAfter - costBefore; // always >= 0
        } else {
            require(q[idx] >= dx, "LMSR: cannot sell more than outstanding");
            qAfter[idx] = q[idx] - dx;
            uint256 costAfter = costFunction(qAfter, b);
            return costBefore - costAfter; // proceeds paid to seller
        }
    }

    /// @notice Implied probability of outcome `idx`, scaled 0-1e18 (i.e. 1e18 = 100%).
    function price(uint256[] memory q, uint256 b, uint256 idx) internal pure returns (uint256) {
        require(idx < q.length, "LMSR: bad outcome index");
        SD59x18 bFixed = sd(int256(b));

        uint256 maxQ = q[0];
        for (uint256 i = 1; i < q.length; i++) {
            if (q[i] > maxQ) maxQ = q[i];
        }
        SD59x18 maxQFixed = sd(int256(maxQ));

        SD59x18 sumExp = convert(int256(0));
        SD59x18 targetExp;
        for (uint256 i = 0; i < q.length; i++) {
            SD59x18 qi = sd(int256(q[i]));
            SD59x18 shifted = qi.sub(maxQFixed).div(bFixed);
            SD59x18 e = shifted.exp();
            sumExp = sumExp.add(e);
            if (i == idx) targetExp = e;
        }

        SD59x18 p = targetExp.div(sumExp);
        int256 raw = SD59x18.unwrap(p);
        require(raw >= 0, "LMSR: negative price, math error");
        return uint256(raw);
    }

    /// @notice Worst-case subsidy the market creator must fund up front: b * ln(n).
    /// @dev This is a hard requirement, not a suggestion -- see LMSR.sol's
    ///      fundAndOpen(), which reverts if this amount isn't provided
    ///      before the market opens to trading.
    function maxSubsidy(uint256 numOutcomes, uint256 b) internal pure returns (uint256) {
        require(numOutcomes >= 2, "LMSR: need >=2 outcomes");
        require(b > 0, "LMSR: b must be > 0");
        SD59x18 bFixed = sd(int256(b));
        SD59x18 n = convert(int256(numOutcomes));
        SD59x18 result = bFixed.mul(n.ln());
        return uint256(SD59x18.unwrap(result));
    }
}
