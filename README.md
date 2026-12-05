# Steam MCP

通过 ChatGPT 网页版只读访问个人 Steam 游戏库。四个工具分别读取游戏库、累计游玩分钟数、过去两周玩过的游戏、指定游戏的成就。每个列表支持分页，每页最多 100 项。

使用 Node.js 24 和 pnpm 11。在项目目录运行 `pnpm install --frozen-lockfile` 和 `pnpm test`。将 wrangler.jsonc 中的 Worker 名称和 PUBLIC_ORIGIN 调整为自己的 workers.dev 地址，再运行 `pnpm exec wrangler login` 和 `pnpm run deploy`。使用 Workers Free 和一个 KV 命名空间保存 OAuth 授权。

在 ChatGPT 网页版的 Plugins 中添加自定义 MCP，填写 Worker 的 HTTPS 地址并加上 `/mcp`，认证选 OAuth、动态客户端注册。在自己 Worker 的授权页面输入 SteamID64 与个人 Steam Web API Key。凭据经加密保存在该次授权中，工具参数无需提供密钥。账户隐私设置会影响可读取的记录。

可以试试“按总时长列出我的前五款游戏”“我过去两周玩了什么”或“列出这款游戏还没解锁的成就”。

[Valve 玩家 API](https://partner.steamgames.com/doc/webapi/IPlayerService) · [Valve 成就 API](https://partner.steamgames.com/doc/webapi/ISteamUserStats)
