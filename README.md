# Steam MCP

通过自己的助手只读访问个人 Steam 游戏库。四个工具分别读取游戏库、累计游玩分钟数、过去两周玩过的游戏、指定游戏的成就。每个列表支持分页，每页最多 100 项。

一台 Worker 对应你自己的一个 Steam 账户。游戏详情需要设为公开，否则读不到记录。

## 让助手帮你安装

把下面这一条命令贴到终端。它会把安装说明放到 Claude Code 和 Codex 都能读到的位置：

```bash
mkdir -p ~/.claude/skills/steam-mcp ~/.agents/skills/steam-mcp && curl -fsSL https://raw.githubusercontent.com/DayuGuo/Steam-MCP/v0.2.0/SKILL.md | tee ~/.claude/skills/steam-mcp/SKILL.md > ~/.agents/skills/steam-mcp/SKILL.md
```

然后对助手说：「请按照 steam-mcp 技能，带我装好并连上。」

不想保存文件的话，打开 [v0.2.0 的 SKILL.md](https://github.com/DayuGuo/Steam-MCP/blob/v0.2.0/SKILL.md)，全选复制，粘贴到对话里，并加上同一句话。

这条地址固定在 v0.2.0，不会跟着 main 分支变。如果下载提示找不到文件，说明这个标签还没发布，等仓库主人打上标签后再试。你手里已经有这份仓库时，直接把根目录的 `SKILL.md` 交给助手。这份说明是写给助手的，你也可以自己照着做。

需要 Node.js 22.12 或更高，以及 pnpm 11。Steam 密钥和访问令牌只在你自己的终端里用 `wrangler secret put` 输入，不要发给助手，也不要写进仓库。

## 可以试的问题

「按总时长列出我的前五款游戏」「我过去两周玩了什么」或「列出这款游戏还没解锁的成就」。

[Valve 玩家 API](https://partner.steamgames.com/doc/webapi/IPlayerService) · [Valve 成就 API](https://partner.steamgames.com/doc/webapi/ISteamUserStats)
