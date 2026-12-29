import { defineEventHandler } from 'nuxt/server';

export default defineEventHandler(() => {
  const body = `# MDR

> Your coding agent and your browser share one memory, stored on your computer. A searchable journal, notes on people and projects, search across past sessions, and scheduled reminders for OpenCode, Claude Code and the Aside browser. MIT.

Homepage: https://mdr.geoql.in
Install: { "plugin": ["@geoql/mdr@latest"] } in opencode.json
Browser and other MCP clients: npx -y @geoql/mdr mcp
Hard fork of https://github.com/ascorbic/macrodata by Matt Kane.
`;
  return new Response(body, {
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
});
