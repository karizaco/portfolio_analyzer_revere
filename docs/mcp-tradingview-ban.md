# TradingView MCP — max 1 instance (2026-12-08)

## What went wrong

`mcp_servers.tradingview` ran raw:

```text
cmd /c npx -y tradingview-mcp-server
```

**Every Codex/Claude session** started a new stdio server. Old processes
were not reaped → **38 orphan `node.exe`**, all TradingView MCP.

There were also **two** TV servers configured (`tradingview` +
`tradingview-advanced`) → up to **2× per session**.

## Policy now

| Rule | |
|------|--|
| **Max instances** | **1** (env `TV_MCP_MAX`, default 1) |
| **Launch path** | `tools/runTradingviewMcpSingleton.ps1` only |
| **Raw `npx -y tradingview-mcp-server`** | **Forbidden** (process hook blocks it) |
| **Second server (`tradingview-advanced`)** | **Omitted** — do not add it back |

### How the singleton works

1. Count existing `tradingview-mcp-server` / `tradingview-mcp` node+cmd processes  
2. Kill oldest until count ≤ `MAX-1`  
3. `exec` / run `npx -y tradingview-mcp-server` on **this** stdio pipe  

So a new session **reclaims** the slot instead of stacking forever.

### Codex config

```toml
[mcp_servers.tradingview]
command = "powershell"
args = [
  "-NoProfile", "-ExecutionPolicy", "Bypass",
  "-File", "C:\\Users\\admin\\Projects\\portfolio_analyzer_revere\\tools\\runTradingviewMcpSingleton.ps1"
]
```

### Ops

```powershell
# force kill all TV MCP leftovers
powershell -NoProfile -ExecutionPolicy Bypass -File tools/killTradingviewMcp.ps1

# optional: allow 2 instances (not recommended)
# set TV_MCP_MAX=2 on the MCP server env in config
```

### Agent rules

- Prefer **not** depending on TradingView MCP for bulk work (process cost).  
- Never spawn raw `npx tradingview-mcp-server` from Bash.  
- If you see many TV nodes again: run `killTradingviewMcp.ps1` and check
  config still points at the singleton wrapper.

### Restart

**Restart Codex / the chat** after config changes so MCP is relaunched
through the wrapper once.
