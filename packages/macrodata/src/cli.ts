/**
 * `mdr` command line, run as `npx @geoql/mdr <command>`.
 */

export const USAGE = `Usage: mdr <command>

Commands:
  mcp   Start the memory MCP server over stdio, for any MCP client

Memory is read from ~/.config/macrodata, or from MACRODATA_ROOT when it is set.
`;

async function startMcpServer(): Promise<void> {
  const { main } = await import('./index.js');
  await main();
}

/** Runs one command and returns the exit code. */
export async function runCli(args: string[], startMcp = startMcpServer): Promise<number> {
  const [command] = args;
  if (command === 'mcp') {
    await startMcp();
    return 0;
  }
  if (command === undefined || command === '--help' || command === '-h') {
    process.stdout.write(USAGE);
    return 0;
  }
  process.stderr.write(`Unknown command: ${command}\n\n${USAGE}`);
  return 1;
}
