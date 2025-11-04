import { createPublicClient, http, parseEther, parseUnits, formatUnits } from 'viem';
import type { Address } from 'viem';
import { mainnet } from 'viem/chains';

// Environment variable to control logging
const SHOW_LOGS = process.env.SHOW_LOGS === 'true';
const log = (...args: any[]) => SHOW_LOGS && console.log(...args);

// Contract addresses on Ethereum mainnet
const UNISWAP_V2_ROUTER = '0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D' as Address;
const WETH_ADDRESS = '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2' as Address;
const USDT_ADDRESS = '0xdAC17F958D2ee523a2206206994597C13D831ec7' as Address;

// ABI for Uniswap V2 Router getAmountsOut function
const ROUTER_ABI = [
  {
    inputs: [
      { name: 'amountIn', type: 'uint256' },
      { name: 'path', type: 'address[]' },
    ],
    name: 'getAmountsOut',
    outputs: [{ name: 'amounts', type: 'uint256[]' }],
    stateMutability: 'view',
    type: 'function',
  },
] as const;

// Interface for single amount query result
interface AmountOutResult {
  amountIn: string;
  amountOut: string;
  amountOutRaw: string;
  blockNumber?: string;
  path: Address[];
}

// Interface for multiple amounts query result
interface MultipleAmountsResult {
  blockNumber: string;
  results: Omit<AmountOutResult, 'blockNumber' | 'path'>[];
  path: Address[];
}

/**
 * Get amount out for a swap using Uniswap V2 Router via multicall
 * @param client - Viem public client
 * @param amountIn - Input amount as string
 * @param direction - Swap direction: ETH_TO_USDT or USDT_TO_ETH
 * @returns Promise with swap result details
 */
async function getAmountOutWithMulticall(
  client: ReturnType<typeof createPublicClient>,
  amountIn: string,
  direction: 'ETH_TO_USDT' | 'USDT_TO_ETH' = 'ETH_TO_USDT'
): Promise<AmountOutResult> {
  // Determine swap path based on direction
  const path: Address[] =
    direction === 'ETH_TO_USDT'
      ? [WETH_ADDRESS, USDT_ADDRESS]
      : [USDT_ADDRESS, WETH_ADDRESS];

  // Convert amountIn to wei (18 decimals for ETH, 6 for USDT)
  const amountInWei =
    direction === 'ETH_TO_USDT'
      ? parseEther(amountIn)
      : parseUnits(amountIn, 6); // USDT has 6 decimals

  try {
    log(`\n🔍 Querying ${direction}...`);
    log(
      `Amount In: ${amountIn} ${direction === 'ETH_TO_USDT' ? 'ETH' : 'USDT'}`
    );

    // Get current block number for consistent multicall
    const startGetBlock = performance.now();
    const blockNumber = await client.getBlockNumber();
    const blockLatency = performance.now() - startGetBlock;
    console.log(`⏱️ [${direction}] Block number fetch latency: ${blockLatency.toFixed(2)}ms`);

    // Execute multicall using viem's built-in multicall
    const startMulticall = performance.now();
    const [amounts] = await client.multicall({
      contracts: [
        {
          address: UNISWAP_V2_ROUTER,
          abi: ROUTER_ABI,
          functionName: 'getAmountsOut',
          args: [amountInWei, path],
        },
      ],
      blockNumber,
    });
    const multicallLatency = performance.now() - startMulticall;
    console.log(`⏱️ Multicall latency: ${multicallLatency.toFixed(2)}ms`);

    // Check if multicall succeeded
    if (amounts.status === 'failure') {
      throw new Error(`Multicall failed: ${amounts.error}`);
    }

    log(`📦 Block Number: ${blockNumber}`);

    // amounts.result[0] is amountIn, amounts.result[1] is amountOut
    const amountOut = amounts.result[1] as bigint | undefined;

    if (direction === 'ETH_TO_USDT') {
      // USDT has 6 decimals
      const amountOutFormatted = formatUnits(amountOut!, 6);
      log(`💰 Amount Out: ${amountOutFormatted} USDT`);
      return {
        amountIn: amountIn,
        amountOut: amountOutFormatted,
  amountOutRaw: amountOut!.toString(),
        blockNumber: blockNumber.toString(),
        path: path,
      };
    } else {
      // ETH has 18 decimals
  const amountOutFormatted = formatUnits(amountOut!, 18);
      console.log(`💰 Amount Out: ${amountOutFormatted} ETH`);
      return {
        amountIn: amountIn,
        amountOut: amountOutFormatted,
  amountOutRaw: amountOut!.toString(),
        blockNumber: blockNumber.toString(),
        path: path,
      };
    }
  } catch (error) {
    console.error('❌ Error executing multicall:', error);
    throw error;
  }
}

/**
 * Query multiple amounts at once using multicall
 * This is more efficient than calling getAmountOutWithMulticall multiple times
 * @param client - Viem public client
 * @param amounts - Array of input amounts as strings
 * @param direction - Swap direction: ETH_TO_USDT or USDT_TO_ETH
 * @returns Promise with all swap results
 */
async function getMultipleAmountsOut(
  client: ReturnType<typeof createPublicClient>,
  amounts: string[],
  direction: 'ETH_TO_USDT' | 'USDT_TO_ETH' = 'ETH_TO_USDT'
): Promise<MultipleAmountsResult> {
  // Determine swap path
  const path: Address[] =
    direction === 'ETH_TO_USDT'
      ? [WETH_ADDRESS, USDT_ADDRESS]
      : [USDT_ADDRESS, WETH_ADDRESS];

  try {
    log(
      `\n🔍 Querying ${amounts.length} amounts for ${direction}...`
    );

    // Get current block number
    const startGetBlock = performance.now();
    const blockNumber = await client.getBlockNumber();
    const blockLatency = performance.now() - startGetBlock;
    console.log(`⏱️ [${direction}] Block number fetch latency: ${blockLatency.toFixed(2)}ms`);

    // Build array of contract calls for multicall
    const contracts = amounts.map((amount) => {
      const amountInWei =
        direction === 'ETH_TO_USDT'
          ? parseEther(amount)
          : parseUnits(amount, 6);

      return {
        address: UNISWAP_V2_ROUTER,
        abi: ROUTER_ABI,
        functionName: 'getAmountsOut' as const,
        args: [amountInWei, path] as const,
      };
    });

    // Execute multicall with all contracts at once
    const startMulticall = performance.now();
    const results = await client.multicall({
      contracts,
      blockNumber,
    });
    const multicallLatency = performance.now() - startMulticall;
    console.log(`⏱️ Multicall latency: ${multicallLatency.toFixed(2)}ms`);

    log(`📦 Block Number: ${blockNumber}`);

    // Process and format all results
    const formattedResults = results.map((result, index) => {
      if (result.status === 'failure') {
        throw new Error(`Call ${index} failed: ${result.error}`);
      }

      const amountsOut = result.result;
      const amountOut = amountsOut[1] as bigint | undefined; // Second element is the output amount

      // Format based on output token decimals
      const amountOutFormatted =
        direction === 'ETH_TO_USDT'
          ? formatUnits(amountOut!, 6)  // USDT
          : formatUnits(amountOut!, 18); // ETH

      log(
        `💰 ${amounts[index]} ${direction === 'ETH_TO_USDT' ? 'ETH' : 'USDT'} → ${amountOutFormatted} ${direction === 'ETH_TO_USDT' ? 'USDT' : 'ETH'}`
      );

      return {
        amountIn: amounts[index]!,
        amountOut: amountOutFormatted,
        amountOutRaw: amountOut!.toString(),
      };
    });

    return {
      blockNumber: blockNumber.toString(),
      results: formattedResults,
      path: path,
    };
  } catch (error) {
    console.error('❌ Error executing multicall:', error);
    throw error;
  }
}

/**
 * Main function to demonstrate usage
 */
async function main() {
  // Connect to Ethereum mainnet
  // You can set RPC_URL via environment variable or use the default public RPC
  const RPC_URL = process.env.RPC_URL || 'https://eth.llamarpc.com';

  const client = createPublicClient({
    chain: mainnet,
    transport: http(RPC_URL),
  });
  
  log(`using ${RPC_URL}`);
  log('🚀 Connecting to Ethereum mainnet...');

  // Test 1: Query single amount ETH -> USDT
  await getAmountOutWithMulticall(client, '1', 'ETH_TO_USDT');

  // Test 2: Query single amount USDT -> ETH
  await getAmountOutWithMulticall(client, '1000', 'USDT_TO_ETH');

  // Test 3: Query multiple amounts at once (batch processing)
  log('\n' + '='.repeat(50));
  await getMultipleAmountsOut(
    client,
    ['0.1', '1', '10', '100'],
    'ETH_TO_USDT'
  );

  log('\n✅ Done!');
}

// Run the script
main().catch((error) => {
  console.error('❌ Error:', error);
  process.exit(1);
});
