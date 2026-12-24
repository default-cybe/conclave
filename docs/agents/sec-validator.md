# sec-validator

Security-mode subagent. Newest Opus (`cliproxy/claude-opus-latest`), then Mythos, then GLM. Runs lane oracle and negative control under a live grant or in a lab; default verdict not reproduced. Captures evidence in `RESULT.txt`. Uses Caido, Playwright and LLDB MCP; tool-proxy-mcp-replay, tool-playwright-two-tenant and tool-post-patch-validation. Full shipped prompt: `packages/core/src/agents-defaults/sec-validator.md`.
