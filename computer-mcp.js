'use strict';
// Computer use's MCP server, as an orb's Claude Code starts it over stdio (Covort writes the config that names it, with
// the port and the orb's own token in its environment). lib/computer-mcp.js does the work.
require('./lib/computer-mcp').main({ stdin: process.stdin, stdout: process.stdout, env: process.env }).then(() => process.exit(0));
