// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

library Strings {
    function toString(uint256 value) internal pure returns (string memory) {
        if (value == 0) {
            return "0";
        }
        uint256 temp = value;
        uint256 digits;
        while (temp != 0) {
            digits++;
            temp /= 10;
        }
        bytes memory buffer = new bytes(digits);
        while (value != 0) {
            digits -= 1;
            buffer[digits] = bytes1(uint8(48 + uint256(value % 10)));
            value /= 10;
        }
        return string(buffer);
    }

    function toHex(uint256 value) internal pure returns (string memory) {
        if (value == 0) {
            return "0x0";
        }
        uint256 temp = value;
        uint256 length = 0;
        while (temp != 0) {
            length++;
            temp >>= 8;
        }
        bytes memory buffer = new bytes(2 + 2 * length);
        buffer[0] = "0";
        buffer[1] = "x";
        while (value != 0) {
            length -= 1;
            buffer[2 * length + 2] = _symtab[value & 0xf];
            value >>= 4;
        }
        return string(buffer);
    }

    bytes16 private constant _symtab = "0123456789abcdef";
}