import { encodeFunctionData, parseAbi, parseEther, type Address, type Hex, type LocalAccount } from 'viem';
import { write, type Step } from './wallet';

// opBNB testnet L1StandardBridge proxy on BSC testnet. The docs table's "L1StandardBridge" row (0xddB9…5B46) is an
// old implementation (version 1.1.0); this proxy reports version 2.2.0 and the same messenger, checked on-chain 16 Dec 2026.
export const OPBNB_TESTNET_BRIDGE: Address = '0x677311Fd2cCc511Bbc0f581E8d9a07B033D5E840';

const abi = parseAbi(['function depositETH(uint32 _minGasLimit, bytes _extraData) payable']);

/** Move tBNB from BSC testnet to the same address on opBNB testnet. Arrives on opBNB a few minutes later. */
export function depositToOpbnb(account: LocalAccount, amount: string, onStep?: (s: Step) => void): Promise<Hex> {
  const data = encodeFunctionData({ abi, functionName: 'depositETH', args: [200_000, '0x'] });
  return write('bsc', account, { to: OPBNB_TESTNET_BRIDGE, value: parseEther(amount), data }, onStep);
}
