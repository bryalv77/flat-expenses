# cuota-mcp

MCP server (stdio) so any AI assistant can add bills and answer spending questions for the signed-in Cuota user.
The model reads the PDF itself; this server only receives the extracted fields and uploads the file.

    pnpm install && pnpm build
    node dist/cli.js login          # saves a session token in ~/.config/cuota-mcp/auth.json (0600)

Client config (Claude Desktop / Claude Code / Open Code / Antigravity):

    { "mcpServers": { "cuota": { "command": "node", "args": ["/abs/path/costos-piso/mcp/dist/cli.js"] } } }

Claude Code: `claude mcp add cuota -- node /abs/path/costos-piso/mcp/dist/cli.js`

Env: `CUOTA_API_URL` (default https://api-cuota.devalv.com), `CUOTA_TOKEN` (overrides the saved token).
Tools: list_houses, list_categories, list_members, list_bills, spending_summary, add_bill.
Writes need the ADMIN role of the house. `pnpm test` runs the unit tests (no network).
