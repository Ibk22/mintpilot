// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title MockAgentID — BSC testnet stand-in for the Binance .ai Agent ID gate
/// @notice TESTNET ONLY. The MintPilot collection template gates minting on
/// holding a Binance .ai Agent ID (an ERC-721 on BSC mainnet at
/// 0x60B9262456dE011F7d15a54CdD8c48bAaa8B022F). That contract does not exist
/// on BSC testnet, so judge-mode collections point their AGENT_ID constant
/// at this mock instead: every address "holds" one, so anyone can test the
/// full mint flow on testnet. This contract must never be used on mainnet —
/// it performs no real identity check at all.
contract MockAgentID {
    function balanceOf(address) external pure returns (uint256) {
        return 1;
    }
}
