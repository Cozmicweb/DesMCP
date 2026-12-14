DesMCP is a Chrome extension that registers WebMCP tools on Desmos' Graphing Calculator.
<br>See example graph [here](https://www.desmos.com/calculator/5muqbym0ux).

## How to use
### Chrome
- Run Chrome with `--remote-debugging-port=9222` and `--user-data-dir="$env:TEMP\DesMCP`.
  - `9222` is the default Chrome debugging port that the agent will use to talk to your browser.
  - `--user-data-dir="$env:TEMP\DesMCP` opens your browser in a temporary profile. This is done because Chrome wont open a debugging port on your default profile ([more info](https://developer.chrome.com/blog/remote-debugging-port)).
- Enable `#enable-webmcp-testing` in your Chromium browser flags (`chrome://flags`). 
- Load the unpacked DesMCP folder in your Chrome extensions (`chrome://extensions`).
  - I don't have $5 to made a CWS developer account.

If it worked, you should see the tools listed in `Developer tools > Application > WebMCP > Available tools`.

### Agent
- Install [Node.js](https://nodejs.org)
- Add the following to your agent's MCP file:
```json
{
  "mcpServers": {
    "webmcp": {
      "command": "npx",
      "args": [
        "-y",
        "chrome-devtools-mcp@latest",
        "--categoryExperimentalWebmcp",
        "--browserUrl=http://127.0.0.1:9222"
      ]
    }
  }
}
```
