// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IERC20 {
    function transfer(address to, uint256 value) external returns (bool);
    function transferFrom(address from, address to, uint256 value) external returns (bool);
    function balanceOf(address account) external view returns (uint256);
}

interface IMockStock {
    function mint(address to, uint256 value) external;
    function burn(address from, uint256 value) external;
}

/// Testnet stand-in for Aerodrome's Metarouter. Base Sepolia only.
///
/// It accepts the same call Stackr sends on mainnet: `execute(commands, inputs, deadline)` with one
/// CL_SWAP_EXACT_IN (0x00) command. That way lib/swap.ts and lib/guard.ts run unchanged. A pool address
/// (the mainnet pool, which the guard insists on) maps to one mock stock token. Fills come at a price the
/// owner pushes from the mainnet pool each tick, less a pool-like fee, and must meet `minAmountOut`.
/// Buys mint the token; sells burn it and pay USDC from this contract's reserve.
contract MockMetarouter {
    struct AmountIn {
        uint8 mode;
        uint256 value;
    }

    struct SwapExactInParams {
        address[] pools;
        address tokenIn;
        AmountIn amountIn;
        bool payerIsUser;
        uint256 minAmountOut;
        address recipient;
    }

    uint256 private constant TOKEN_UNIT = 1e8;

    address public owner;
    address public immutable usdc;
    /// Fee per swap, in bps. Aerodrome's stock pools charge 5.
    uint256 public feeBps = 5;

    mapping(address => address) public poolToken;
    /// USDC base units (6 decimals) per whole token.
    mapping(address => uint256) public priceMicro;
    mapping(address => uint256) public priceUpdatedAt;

    event Swap(address indexed payer, address indexed recipient, address indexed token, bool buy, uint256 amountIn, uint256 amountOut);
    event PriceSet(address indexed token, uint256 priceMicro);

    constructor(address usdc_) {
        owner = msg.sender;
        usdc = usdc_;
    }

    modifier onlyOwner() {
        require(msg.sender == owner, "not owner");
        _;
    }

    function setPool(address pool, address token) external onlyOwner {
        poolToken[pool] = token;
    }

    function setPrice(address token, uint256 price) external onlyOwner {
        require(price > 0, "price");
        priceMicro[token] = price;
        priceUpdatedAt[token] = block.timestamp;
        emit PriceSet(token, price);
    }

    function setPrices(address[] calldata tokens, uint256[] calldata prices) external onlyOwner {
        require(tokens.length == prices.length, "length");
        for (uint256 i = 0; i < tokens.length; i++) {
            require(prices[i] > 0, "price");
            priceMicro[tokens[i]] = prices[i];
            priceUpdatedAt[tokens[i]] = block.timestamp;
            emit PriceSet(tokens[i], prices[i]);
        }
    }

    function setFeeBps(uint256 fee) external onlyOwner {
        require(fee <= 100, "fee");
        feeBps = fee;
    }

    /// Testnet only: hands a wallet some mock stock, so a sell can be tried without a buy first.
    function seed(address token, address to, uint256 value) external onlyOwner {
        IMockStock(token).mint(to, value);
    }

    function withdraw(address token, address to, uint256 value) external onlyOwner {
        require(IERC20(token).transfer(to, value), "transfer");
    }

    function execute(bytes calldata commands, bytes[] calldata inputs, uint256 deadline) external payable returns (uint256 amountOut) {
        require(msg.value == 0, "no eth");
        require(block.timestamp <= deadline, "expired");
        require(commands.length == 1 && commands[0] == 0x00 && inputs.length == 1, "unsupported command");

        SwapExactInParams memory p = abi.decode(inputs[0], (SwapExactInParams));
        require(p.pools.length == 1, "one pool");
        require(p.payerIsUser && p.amountIn.mode == 0, "exact amount from payer only");
        address token = poolToken[p.pools[0]];
        require(token != address(0), "unknown pool");
        uint256 price = priceMicro[token];
        require(price > 0, "no price");

        uint256 amount = p.amountIn.value;
        bool buy;
        if (p.tokenIn == usdc) {
            buy = true;
            require(IERC20(usdc).transferFrom(msg.sender, address(this), amount), "pay usdc");
            amountOut = (amount * TOKEN_UNIT / price) * (10_000 - feeBps) / 10_000;
            require(amountOut >= p.minAmountOut, "too little received");
            IMockStock(token).mint(p.recipient, amountOut);
        } else if (p.tokenIn == token) {
            require(IERC20(token).transferFrom(msg.sender, address(this), amount), "pay token");
            amountOut = (amount * price / TOKEN_UNIT) * (10_000 - feeBps) / 10_000;
            require(amountOut >= p.minAmountOut, "too little received");
            IMockStock(token).burn(address(this), amount);
            require(IERC20(usdc).transfer(p.recipient, amountOut), "usdc reserve too low");
        } else {
            revert("token not in pool");
        }
        emit Swap(msg.sender, p.recipient, token, buy, amount, amountOut);
    }
}
