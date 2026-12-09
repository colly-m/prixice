// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { IERC20 } from "../interfaces/IERC20.sol";
import { Ownable } from "../interfaces/Ownable.sol";
import { ERC1155 } from "../interfaces/ERC1155.sol";
import { ReentrancyGuard } from "../interfaces/ReentrancyGuard.sol";
import { LMSRMath } from "./LMSRMath.sol";

/// @title LMSR
/// @notice A single N-outcome LMSR prediction market, collateralized in USDC.
///
/// @dev What changed vs. the previous draft, and why:
///
///  - POSITIONS ARE NOW REAL TOKENS. Every buy mints ERC-1155 shares to the
///    buyer (tokenId = outcome index within THIS market); every sell/claim
///    burns them via OpenZeppelin's `_burn`, which reverts if the caller
///    doesn't hold that balance. The previous draft tracked only a global
///    per-outcome counter and never recorded who owned what — meaning
///    `sell()` had no way to check ownership at all, and let anyone
///    extract real USDC by calling it directly. That's fixed structurally
///    here, not patched with an extra `require`.
///
///  - buy()/sell() COSTS COME FROM LMSRMath, THE SAME LIBRARY getPrice()
///    USES. The previous draft priced trades with an unrelated ad hoc
///    formula in the contract itself, so the displayed price and the
///    actual execution price disagreed. There is now exactly one source
///    of truth for pricing.
///
///  - THE MARKET MUST BE SUBSIDY-FUNDED BEFORE IT OPENS (fundAndOpen).
///    This is what makes the "contract can always pay whichever outcome
///    wins" guarantee actually true on-chain, not just in theory — see
///    LMSRMath's doc comment for the proof sketch.
///
///  - SLIPPAGE PROTECTION on both buy() and sell() (maxCost / minReceived)
///    since public-mempool trades are otherwise sandwichable.
///
///  - withdrawFees() is gone. Fees are settled inline on every buy(), so
///    there is no separate fee balance sitting in the contract to
///    withdraw — the previous version's withdrawFees() would have drained
///    the entire trading pool (not just fees) if its native-ETH/USDC
///    balance bug had ever been "fixed" without also fixing this.
contract LMSR is Ownable, ERC1155, ReentrancyGuard {
    /// @dev Shares are 18-decimal fixed point; USDC is 6-decimal. This is
    ///      the ONLY place that conversion happens in the whole contract.
    uint256 public constant SHARE_TO_USDC_SCALE = 1e12; // 1e18 / 1e6

    IERC20 public immutable usdc;
    string public question;
    string[] public outcomeNames;
    uint256[] public q; // per-outcome quantities, 18-decimal shares-fixed-point
    uint256 public immutable b; // LMSR liquidity parameter, 18-decimal fixed point

    address public resolver; // e.g. the OracleAdapter / dispute-resolution multisig
    uint256 public feeBasisPoints;
    address public feeRecipient;

    bool public open;
    bool public resolved;
    bool public paused;
    uint256 public winningOutcome;

    event MarketFundedAndOpened(uint256 subsidyUsdc);
    event Trade(
        address indexed trader,
        uint256 indexed outcomeId,
        bool isBuy,
        uint256 shares,
        uint256 usdcAmount,
        uint256 fee
    );
    event MarketResolved(uint256 indexed winningOutcomeId);
    event Claimed(address indexed trader, uint256 shares, uint256 usdcAmount);
    event Paused(bool isPaused);

    modifier tradingOpen() {
        require(open && !paused, "LMSR: trading not open");
        _;
    }

    modifier onlyResolver() {
        require(msg.sender == resolver, "LMSR: not resolver");
        _;
    }

    constructor(
        address _usdc,
        string memory _question,
        string[] memory _outcomeNames,
        uint256 _b,
        uint256 _feeBasisPoints,
        address _feeRecipient,
        address _resolver,
        string memory _uri
    ) ERC1155(_uri) {
        require(_outcomeNames.length >= 2, "LMSR: need >=2 outcomes");
        require(_usdc != address(0) && _feeRecipient != address(0) && _resolver != address(0), "LMSR: zero address");
        require(_feeBasisPoints <= 1000, "LMSR: fee too high"); // hard cap 10%

        usdc = IERC20(_usdc);
        question = _question;
        b = _b;
        feeBasisPoints = _feeBasisPoints;
        feeRecipient = _feeRecipient;
        resolver = _resolver;

        outcomeNames = _outcomeNames;
        q = new uint256[](_outcomeNames.length);
        // q starts at all zeros -> LMSRMath.price() returns exactly 1/n for
        // every outcome, i.e. a genuinely uninformed market, not a
        // hardcoded-looking 50/50 patch. See fundAndOpen() for how to seed
        // an informed opening price instead.
    }

    /// @notice Pulls the required LMSR subsidy from the caller and opens the
    ///         market. MUST be called before any buy()/sell() will succeed.
    /// @param seedOutcomeId Optional: pass type(uint256).max for "no seed
    ///        trade". If you want the market to open at an informed price
    ///        (e.g. from the AI pace model) rather than a flat 1/n, pass a
    ///        valid outcome index and `seedShares` — this executes a real
    ///        LMSR buy against the treasury's own subsidy-funded liquidity
    ///        before opening to the public, per the seeding approach
    ///        discussed for the Delta markets.
    function fundAndOpen(
        uint256 seedOutcomeId,
        uint256 seedShares
    ) external onlyOwner nonReentrant {
        require(!open, "LMSR: already open");

        uint256 subsidy18 = LMSRMath.maxSubsidy(q.length, b);
        uint256 subsidyUsdc = _ceilDiv(subsidy18, SHARE_TO_USDC_SCALE);
        usdc.transferFrom(msg.sender, address(this), subsidyUsdc);

        open = true;
        emit MarketFundedAndOpened(subsidyUsdc);

        if (seedOutcomeId != type(uint256).max && seedShares > 0) {
            _executeBuy(msg.sender, seedOutcomeId, seedShares, type(uint256).max);
        }
    }

    // ----- Trading -----

    /// @param maxCostUsdc Slippage protection: reverts if actual cost + fee exceeds this.
    function buy(uint256 outcomeId, uint256 shares, uint256 maxCostUsdc)
        external
        nonReentrant
        tradingOpen
    {
        _executeBuy(msg.sender, outcomeId, shares, maxCostUsdc);
    }

    function _executeBuy(address trader, uint256 outcomeId, uint256 shares, uint256 maxCostUsdc) internal {
        require(outcomeId < q.length, "LMSR: bad outcome");
        require(shares > 0, "LMSR: zero shares");

        uint256 cost18 = LMSRMath.costOfTrade(q, b, outcomeId, shares, true);
        uint256 costUsdc = _ceilDiv(cost18, SHARE_TO_USDC_SCALE); // round up: protocol-favoring
        uint256 fee = (costUsdc * feeBasisPoints) / 1e4;
        uint256 totalUsdc = costUsdc + fee;

        require(totalUsdc <= maxCostUsdc, "LMSR: slippage exceeded");

        usdc.transferFrom(trader, address(this), totalUsdc);
        if (fee > 0) {
            usdc.transfer(feeRecipient, fee);
        }

        q[outcomeId] += shares;
        _mint(trader, outcomeId, shares, bytes(""));

        emit Trade(trader, outcomeId, true, shares, totalUsdc, fee);
    }

    /// @param minReceivedUsdc Slippage protection: reverts if actual proceeds fall below this.
    function sell(uint256 outcomeId, uint256 shares, uint256 minReceivedUsdc)
        external
        nonReentrant
        tradingOpen
    {
        require(outcomeId < q.length, "LMSR: bad outcome");
        require(shares > 0, "LMSR: zero shares");
        // balanceOf/_burn below is the ownership check the previous draft
        // was missing entirely — this reverts if msg.sender doesn't hold
        // `shares` of this outcome's ERC-1155 token.
        _burn(msg.sender, outcomeId, shares);

        uint256 proceeds18 = LMSRMath.costOfTrade(q, b, outcomeId, shares, false);
        uint256 proceedsUsdc = proceeds18 / SHARE_TO_USDC_SCALE; // round down: protocol-favoring

        require(proceedsUsdc >= minReceivedUsdc, "LMSR: slippage exceeded");

        q[outcomeId] -= shares;
        usdc.transfer(msg.sender, proceedsUsdc);

        emit Trade(msg.sender, outcomeId, false, shares, proceedsUsdc, 0);
    }

    // ----- Resolution & claiming -----

    function resolve(uint256 _winningOutcome) external onlyResolver {
        require(open, "LMSR: not open");
        require(_winningOutcome < q.length, "LMSR: bad outcome");
        open = false;
        resolved = true;
        winningOutcome = _winningOutcome;
        emit MarketResolved(_winningOutcome);
    }

    /// @notice Redeem winning shares for $1 (USDC) each. Reverts harmlessly
    ///         (zero balance burn) for anyone holding only losing shares —
    ///         those are simply worthless, no explicit burn needed for them.
    function claim() external nonReentrant {
        require(resolved, "LMSR: not resolved");
        uint256 shares = balanceOf(msg.sender, winningOutcome);
        require(shares > 0, "LMSR: nothing to claim");

        _burn(msg.sender, winningOutcome, shares);
        uint256 payoutUsdc = shares / SHARE_TO_USDC_SCALE; // round down: protocol-favoring
        usdc.transfer(msg.sender, payoutUsdc);

        emit Claimed(msg.sender, shares, payoutUsdc);
    }

    // ----- Views -----

    function getPrice(uint256 outcomeId) external view returns (uint256) {
        return LMSRMath.price(q, b, outcomeId);
    }

    function quoteBuyCost(uint256 outcomeId, uint256 shares) external view returns (uint256 costUsdcIncludingFee) {
        uint256 cost18 = LMSRMath.costOfTrade(q, b, outcomeId, shares, true);
        uint256 costUsdc = _ceilDiv(cost18, SHARE_TO_USDC_SCALE);
        uint256 fee = (costUsdc * feeBasisPoints) / 1e4;
        return costUsdc + fee;
    }

    function quoteSellProceeds(uint256 outcomeId, uint256 shares) external view returns (uint256 proceedsUsdc) {
        uint256 proceeds18 = LMSRMath.costOfTrade(q, b, outcomeId, shares, false);
        return proceeds18 / SHARE_TO_USDC_SCALE;
    }

    function getQuantities() external view returns (uint256[] memory) {
        return q;
    }

    /// @notice The single, correct source of truth for this market's collateral.
    ///         (The previous draft summed `usdc.balanceOf` once per outcome in
    ///         a loop, over-counting by up to Nx, and separately confused
    ///         native ETH balance with USDC balance elsewhere.)
    function getCollateralBalance() external view returns (uint256) {
        return usdc.balanceOf(address(this));
    }

    // ----- Admin -----

    function setPaused(bool _paused) external onlyOwner {
        paused = _paused;
        emit Paused(_paused);
    }

    function setResolver(address _resolver) external onlyOwner {
        require(_resolver != address(0), "LMSR: zero address");
        resolver = _resolver;
    }

    function _ceilDiv(uint256 a, uint256 divisor) internal pure returns (uint256) {
        return (a + divisor - 1) / divisor;
    }
}
