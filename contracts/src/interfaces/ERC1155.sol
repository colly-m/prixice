// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

contract ERC1155 {
    string public uri;
    
    mapping(address => mapping(uint256 => uint256)) private _balances;
    mapping(address => mapping(address => bool)) private _operatorApproved;

    event URI(string value, uint256 indexed userId);
    event TransferSingle(address indexed operator, address indexed from, address to, uint256 id, uint256 value);
    event TransferBatch(address indexed operator, address indexed from, address to, uint256[] ids, uint256[] values);
    event ApprovalForAll(address indexed account, address indexed operator, bool approved);

    constructor(string memory _uri) {
        uri = _uri;
    }

    function balanceOf(address account, uint256 id) public view returns (uint256) {
        return _balances[account][id];
    }

    function balanceOfBatch(address[] calldata accounts, uint256[] calldata ids) public view returns (uint256[] memory) {
        uint256[] memory balances = new uint256[](accounts.length);
        for (uint256 i = 0; i < accounts.length; i++) {
            balances[i] = _balances[accounts[i]][ids[i]];
        }
        return balances;
    }

    function setApprovalForAll(address operator, bool approved) public {
        _operatorApproved[msg.sender][operator] = approved;
        emit ApprovalForAll(msg.sender, operator, approved);
    }

    function isApprovedForAll(address account, address operator) public view returns (bool) {
        return _operatorApproved[account][operator] || account == operator;
    }

    function safeTransferFrom(address from, address to, uint256 id, uint256 amount, bytes calldata data) public {
        _safeTransferFrom(from, to, id, amount, data);
    }

    function safeBatchTransferFrom(address from, address to, uint256[] calldata ids, uint256[] calldata amounts, bytes calldata data) public {
        require(ids.length == amounts.length, "ERC1155: ids and amounts length mismatch");
        for (uint256 i = 0; i < ids.length; i++) {
            _safeTransferFrom(from, to, ids[i], amounts[i], data);
        }
        emit TransferBatch(msg.sender, from, to, ids, amounts);
    }

    function _safeTransferFrom(address from, address to, uint256 id, uint256 amount, bytes memory data) internal {
        require(from != address(0), "ERC1155: from zero");
        require(to != address(0), "ERC1155: to zero");

        if (!_operatorApproved[from][msg.sender] && msg.sender != from && msg.sender != address(this)) {
            revert("ERC1155: not approved");
        }

        uint256 balance = _balances[from][id];
        require(balance >= amount, "ERC1155: insufficient balance");

        unchecked {
            _balances[from][id] = balance - amount;
            _balances[to][id] += amount;
        }

        _afterTokenTransfer(from, to, id, amount, data);
        emit TransferSingle(msg.sender, from, to, id, amount);
    }

    function _mint(address to, uint256 id, uint256 amount, bytes memory data) internal {
        if (amount == 0) return;
        _balances[to][id] += amount;
        _afterTokenTransfer(address(0), to, id, amount, data);
        emit TransferSingle(address(0), address(0), to, id, amount);
    }

    function _burn(address from, uint256 id, uint256 amount) internal {
        require(from != address(0), "ERC1155: from zero");
        uint256 balance = _balances[from][id];
        require(balance >= amount, "ERC1155: insufficient balance");
        unchecked {
            _balances[from][id] = balance - amount;
        }
        _afterTokenTransfer(from, address(0), id, amount, bytes(""));
        emit TransferSingle(address(0), from, address(0), id, amount);
    }

    function setURI(string memory newUri) internal {
        uri = newUri;
    }

    function _beforeTokenTransfer(address operator, address from, address to, uint256 id, uint256 amount, bytes memory data) internal virtual {}

    function _afterTokenTransfer(address from, address to, uint256 id, uint256 amount, bytes memory data) internal virtual {
        _beforeTokenTransfer(msg.sender, from, to, id, amount, data);
    }
}