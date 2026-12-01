// Crypto networks people can choose when they say where to receive USDT/USDC.
// Only the network the escrow contract runs on can be paid out automatically. The others are saved for staff payouts.
export const NETWORKS = {
  TRON: { label: 'Tron (TRC20)', kind: 'tron', fee: 'Low fee, very popular for USDT' },
  ARBITRUM: { label: 'Arbitrum One', kind: 'evm', fee: 'Very low fee, fast' },
  BSC: { label: 'BNB Chain (BEP20)', kind: 'evm', fee: 'Cheapest withdrawal, 0.01 USDT' },
  POLYGON: { label: 'Polygon', kind: 'evm', fee: 'Very low fee' },
  OPTIMISM: { label: 'Optimism', kind: 'evm', fee: 'Very low fee' },
  ETHEREUM: { label: 'Ethereum (ERC20)', kind: 'evm', fee: 'High fee. Use only if you must' },
};
// Facts about the chain the escrow runs on: the money for gas, the name Binance uses when you withdraw, Binance's withdrawal fee, Transak's network name.
// Binance fees are the ones the owner checked: BNB Chain 0.01, Polygon 0.03, Optimism 0.04 USDT.
export const CHAIN_INFO = {
  ARBITRUM: { gas: 'ETH', binance: 'Arbitrum One', binance_fee: null, transak: 'arbitrum', explorer: { 42161: 'https://arbiscan.io', 421614: 'https://sepolia.arbiscan.io' } },
  BSC: { gas: 'BNB', binance: 'BNB Smart Chain (BEP20)', binance_fee: 0.01, transak: 'bsc', explorer: { 56: 'https://bscscan.com' } },
  POLYGON: { gas: 'POL', binance: 'Polygon', binance_fee: 0.03, transak: 'polygon', explorer: { 137: 'https://polygonscan.com' } },
  OPTIMISM: { gas: 'ETH', binance: 'Optimism', binance_fee: 0.04, transak: 'optimism', explorer: { 10: 'https://optimistic.etherscan.io' } },
};
const RX = { evm: /^0x[0-9a-fA-F]{40}$/, tron: /^T[1-9A-HJ-NP-Za-km-z]{33}$/ };
export const validAddress = (network, addr) => !!NETWORKS[network] && RX[NETWORKS[network].kind].test(String(addr || '').trim());
export const validBinanceUid = (uid) => /^\d{6,12}$/.test(String(uid || '').trim());
