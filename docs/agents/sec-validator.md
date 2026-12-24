# sec-validator

Security-mode subagent. Opus 5.5 (`cliproxy/claude-opus-5-5`), then Mythos 5.2, then the newest GLM. The first two are fixed versions: a judge changes only after it was measured. Runs lane oracle and negative control under a live grant or in a lab; default verdict not reproduced. Captures evidence in `RESULT.txt`. Uses Caido, Playwright and LLDB MCP; tool-proxy-mcp-replay, tool-playwright-two-tenant and tool-post-patch-validation. Full shipped prompt: `packages/core/src/agents-defaults/sec-validator.md`.
