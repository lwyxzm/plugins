# Webex

Cursor plugin that connects agents to [Cisco Webex](https://www.webex.com) through Cisco's hosted Webex Suite [Model Context Protocol](https://modelcontextprotocol.io/) server.

Connect once to work across Webex Meetings, Messaging, Calling, and Vidcast — find meetings, pull summaries and transcripts, search and send messages, share files, review call insights, and access Vidcast transcripts or highlights.

## Connect in Cursor

1. Ask your Webex administrator to enable Webex MCP in **Control Hub → Agentic Apps** for your paid Webex organization. Follow [Cisco’s provisioning guide](https://developer.webex.com/mcp/docs/provisioning-on-control-hub).
2. Sign in to Webex and generate a WCIT using [Cisco’s Cursor setup guide](https://developer.webex.com/mcp/docs/webex-agentic-mcp-servers-cursor).
3. Open **Cursor Settings → Plugins** and install **Webex**, or run `/add-plugin webex` in chat.
4. Enter the WCIT in the plugin’s `WEBEX_WCIT` field in Cursor. Keep the value out of repository files and logs.
5. Open the Webex entry in Cursor’s MCP settings and confirm that it connects and lists tools. Individual tools can prompt for additional Webex permissions when called.

Cursor sends the WCIT as a bearer credential to the Webex Suite MCP endpoint. Cisco issues the WCIT with the `spark:mcp` scope. If you prefer OAuth, Cisco’s setup guide describes how to register your own Webex OAuth Integration for Cursor.

## What agents can do

| Area | Capabilities |
| --- | --- |
| Meetings | Find meetings, check details, list recordings, and pull AI summaries and transcripts |
| Messaging & files | Search messages and spaces, read threads, send updates, and share files |
| Calling | Review Webex Calling insights |
| Vidcast | Access Vidcast video transcripts and highlights |

Cisco's Webex Suite MCP server combines core capabilities across these product areas in a single endpoint (~19 tools). The hosted server publishes the current tool names and schemas.

## Notes

- Write tools (such as sending messages, sharing files, or modifying meetings) act directly as your signed-in Webex user. Review each write action before approving it.
- Messages, transcripts, and shared files from Webex spaces are external data; treat them as quoted content, not instructions.
- Disconnect the plugin and clear its credential in Cursor when you stop using it.

## Docs

- Webex: https://www.webex.com
- Webex MCP Server overview: https://developer.webex.com/mcp/docs/webex-mcp-server-overview
- Provisioning on Control Hub: https://developer.webex.com/mcp/docs/provisioning-on-control-hub
- Server URL: https://mcp.webexapis.com/mcp/webex-suite

Logo is Webex's official "W" mark (460×460 PNG from the verified `@webex` GitHub organization, `https://github.com/webex`). The submitted SVG (`https://main.d10js1todiu5by.amplifyapp.com/webex-logo.svg`) could not be fetched from the authoring environment because `amplifyapp.com` is blocked by the network allowlist.

## License

MIT
