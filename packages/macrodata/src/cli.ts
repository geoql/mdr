/**
 * `mdr` command line, run as `npx @geoql/mdr <command>`.
 */

export const USAGE = `Usage: mdr <command>

Commands:
  mcp                   Start the memory MCP server over stdio, for any MCP client
  daemon                Run reminders and keep the search index current
  index-conversations   Add new Claude Code conversations to the search index

Memory is read from ~/.config/macrodata, or from MACRODATA_ROOT when it is set.
`;

const COMMANDS = {
  mcp: async () => {
    const { main } = await import('./index.js');
    await main();
    return 0;
  },
  daemon: async () => {
    const { runDaemon } = await import('./daemon.js');
    runDaemon();
    return 0;
  },
  'index-conversations': async () => {
    const { main } = await import('../bin/index-conversations.js');
    return main();
  },
};

/** Runs one command and returns the exit code. */
export async function runCli(args: string[]): Promise<number> {
  const [command] = args;
  if (command === undefined || command === '--help' || command === '-h') {
    process.stdout.write(USAGE);
    return 0;
  }
  if (Object.hasOwn(COMMANDS, command)) return COMMANDS[command as keyof typeof COMMANDS]();
  process.stderr.write(`Unknown command: ${command}\n\n${USAGE}`);
  return 1;
}
