// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// Testnet stand-in for a tokenized stock (e.g. tNVDAc on Base Sepolia). Base Sepolia mocks only.
/// Deploy with 8 decimals like the mainnet tokens (6 makes a local mock USDC for tests). Only the minter (the mock router) can mint or burn.
/// `balanceOfUI` and `isAuthorized` exist because Stackr reads them from the real tokens.
contract MockStockToken {
    string public name;
    string public symbol;
    uint8 public immutable decimals;
    uint256 public totalSupply;
    address public owner;
    address public minter;

    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    constructor(string memory name_, string memory symbol_, uint8 decimals_) {
        name = name_;
        decimals = decimals_;
        symbol = symbol_;
        owner = msg.sender;
    }

    function setMinter(address minter_) external {
        require(msg.sender == owner, "not owner");
        minter = minter_;
    }

    function mint(address to, uint256 value) external {
        require(msg.sender == minter, "not minter");
        totalSupply += value;
        balanceOf[to] += value;
        emit Transfer(address(0), to, value);
    }

    function burn(address from, uint256 value) external {
        require(msg.sender == minter, "not minter");
        balanceOf[from] -= value;
        totalSupply -= value;
        emit Transfer(from, address(0), value);
    }

    function approve(address spender, uint256 value) external returns (bool) {
        allowance[msg.sender][spender] = value;
        emit Approval(msg.sender, spender, value);
        return true;
    }

    function transfer(address to, uint256 value) external returns (bool) {
        _move(msg.sender, to, value);
        return true;
    }

    function transferFrom(address from, address to, uint256 value) external returns (bool) {
        uint256 allowed = allowance[from][msg.sender];
        if (allowed != type(uint256).max) {
            require(allowed >= value, "allowance");
            allowance[from][msg.sender] = allowed - value;
        }
        _move(from, to, value);
        return true;
    }

    /// Mainnet tokens show shares through a multiplier. On testnet one token is one share.
    function balanceOfUI(address account) external view returns (uint256) {
        return balanceOf[account];
    }

    function uiMultiplier() external pure returns (uint256) {
        return 1e18;
    }

    function isAuthorized(address) external pure returns (bool) {
        return true;
    }

    function _move(address from, address to, uint256 value) private {
        require(balanceOf[from] >= value, "balance");
        balanceOf[from] -= value;
        balanceOf[to] += value;
        emit Transfer(from, to, value);
    }
}
