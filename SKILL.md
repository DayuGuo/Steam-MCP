---
name: steam-mcp
description: >-
  带领用户把只读 Steam MCP 部署到 Cloudflare Workers，设好密钥并连到他正在用的助手。
  Use when installing, deploying, or connecting this Steam MCP server
  (library, playtime, recent games, achievements) to ChatGPT, Claude,
  Claude Code, Grok, Codex, Cursor, or another remote MCP client.
---

# 安装只读 Steam MCP

你在帮一个人把他自己的 [Steam MCP](https://github.com/DayuGuo/Steam-MCP) 部署到 Cloudflare Workers，并连到他正在用的助手。按顺序做。能自己跑的命令自己跑。需要他的浏览器、账号或密钥时停下来，把命令原样给他，等他回复完成后再继续。

这份文件可以放在 `~/.claude/skills/steam-mcp/SKILL.md`（Claude Code）、`~/.agents/skills/steam-mcp/SKILL.md`（Codex），也可以整份粘贴进任意对话。目录名必须是 `steam-mcp`。

## 密钥

绝对不要做这些事：

- 把 Steam Web API Key、SteamID64、MCP 访问令牌写进对话、命令参数、仓库、`wrangler.jsonc`、`.dev.vars`、`.env` 或 git commit
- 自己运行 `wrangler secret put`，或用管道、`--value`、环境变量把密钥喂给它。下面三条命令只能由用户在自己的终端里运行
- 复述用户贴出来的密钥。如果他已经把密钥贴进对话，告诉他这段内容已经暴露：请到 Steam 重新生成 Web API Key，并自己另生成一枚访问令牌。旧值不要再出现在任何命令里
- 运行会把密钥打出来的命令，也不要为了测试去 `curl` 一个带 `Authorization` 的地址

用户在自己的终端生成访问令牌。你不要代跑：

```bash
openssl rand -base64 32
```

没有 openssl 时：

```bash
node -e "process.stdout.write(require('crypto').randomBytes(32).toString('base64')+'\n')"
```

令牌至少 32 个字符，不能有空格。请他存进密码管理器。你只需要知道他已经生成，不需要看到内容。

三个密钥的名字是固定的：

| 名字 | 用户输入的内容 |
| --- | --- |
| `STEAM_WEB_API_KEY` | Steam Web API Key，32 位十六进制 |
| `STEAM_ID` | SteamID64，17 位数字 |
| `MCP_ACCESS_TOKEN` | 刚生成的访问令牌 |

Worker 用这枚访问令牌核对 `Authorization: Bearer …`，也接受下面列出的 OAuth。同意页不再询问 Steam 密钥。一台 Worker 只读这一个 Steam 账户。

你写进配置文件的内容只能引用环境变量名 `STEAM_MCP_TOKEN`。这个变量的值就是访问令牌本身，不要带 `Bearer ` 前缀。完整请求头写成 `Authorization: Bearer ${STEAM_MCP_TOKEN}` 时，前缀只出现一次。

## 只用 v0.2.0

不要用 `main`，也不要换别的提交。

```bash
git clone --depth 1 --branch v0.2.0 https://github.com/DayuGuo/Steam-MCP.git
cd Steam-MCP
```

git 如果找不到 `v0.2.0`，就停下来。告诉用户：维护者还没有在合并之后打上这个标签。不要改用 `main`。

## 检查前提

1. `node -v` 必须是 22.12 或更高。不够就停，请用户安装 Node.js 22 或 24。不要改仓库的引擎要求。
2. `git --version` 要能用。
3. pnpm 用 11.25.0，这是仓库锁定的版本。没有就运行 `corepack enable` 和 `corepack prepare pnpm@11.25.0 --activate`。不要安装 pnpm 12。
4. 用户需要自己的 Cloudflare 账号。Workers 免费计划够用，还要能创建一个 KV 命名空间。没有账号就请他到 https://dash.cloudflare.com/sign-up 注册。这一步不要运行 wrangler，登录放在依赖装好之后。
5. Steam Web API Key：请他打开 https://steamcommunity.com/dev/apikey 确认已经有一把，或当场注册。注册时的域名填 `localhost` 即可。不要让他把 Key 贴到对话里。
6. 隐私：请他打开 https://steamcommunity.com/my/edit/settings ，把「游戏详情」设为公开。不公开就读不到记录。个人资料本身可以不公开。
7. SteamID64 是 17 位数字，在 https://store.steampowered.com/account/ 的账户名下面。他稍后在终端里输入，不要贴到对话里。

## 安装并测试

```bash
pnpm install --frozen-lockfile
pnpm test
```

测试通过后再部署。失败就停，把错误告诉用户。不要改源码来凑过测试，除非他另外要求你修代码。

然后检查 Cloudflare 登录：

```bash
pnpm exec wrangler whoami
```

失败的话请用户在项目目录自己运行 `pnpm exec wrangler login`，在浏览器里完成，然后告诉你一声。不要让他把回调地址贴回来。

## 升级已经部署过的 Worker

先看 `wrangler.jsonc`。如果里面已经有 KV 的 `id`，并且 `PUBLIC_ORIGIN` 已经是这个 Worker 的真实 https 地址，这是升级，不是新装。不要新建 KV，也不要改 `PUBLIC_ORIGIN`，不要再部署两次。新建命名空间会让已经连上的授权全部失效。

旧版本把 SteamID 和 API Key 加密存在每次 OAuth 授权里。这一版不再读取那些记录，工具只使用 Worker 密钥。

1. 保留现有的 KV `id` 和 `PUBLIC_ORIGIN`。
2. 部署这一版代码：`pnpm run deploy`。
3. 请用户在项目目录、在自己的终端里依次运行下面三条。你不要代跑。`STEAM_ID` 和 `STEAM_WEB_API_KEY` 必须是他以前在同意页提交的那一个账户，否则会读到另一个游戏库。Key 是 32 位十六进制，SteamID 是 17 位数字，访问令牌至少 32 个字符且没有空格。

   ```bash
   pnpm exec wrangler secret put STEAM_WEB_API_KEY
   pnpm exec wrangler secret put STEAM_ID
   pnpm exec wrangler secret put MCP_ACCESS_TOKEN
   ```

4. 做完就跳到「检查部署」。不要做「配置并部署」，那一节会新建 KV。
5. 原来的 ChatGPT 访问令牌仍然有效。三个密钥设好之后，不必为了升级重新点同意。工具若说还没有可用的 Steam 账户，就是密钥还没设好或格式不对。
6. 旧授权里仍加密保存着当时提交的 Steam 密钥，新代码不会读它们。想停用旧记录时，让用户在 ChatGPT 里断开这个插件再重新连接。不要把 KV 里的内容复制出来，也不要为了升级删除整个命名空间。

## 配置并部署

下面是新安装。升级请走上一节。

第一次部署时 `PUBLIC_ORIGIN` 还是示例地址，这时用 curl 会得到 404。不要把它当成部署失败。改完地址并第二次部署之后，再做「检查部署」。

1. 已经登录 Cloudflare 之后创建 KV：

   ```bash
   pnpm exec wrangler kv namespace create OAUTH_KV
   ```

   把输出里的 `id` 写进 `wrangler.jsonc` 的 `kv_namespaces`。这个 id 不是密钥。不要把三个密钥写进这个文件。

2. Worker 名称默认是 `steam-readonly-mcp`。部署若说名字已被占用，改成小写字母、数字和连字符，例如 `steam-mcp-` 加上用户认可的一小段。名字定下来之后再设密钥，密钥是按 Worker 名字保存的。

3. 部署一次：

   ```bash
   pnpm run deploy
   ```

4. 从输出里复制 `https://<名字>.<子域>.workers.dev`。不要带路径，不要带末尾斜杠。写进 `wrangler.jsonc` 的 `vars.PUBLIC_ORIGIN`，换掉 `https://steam-readonly-mcp.example`。

5. 再部署一次。`PUBLIC_ORIGIN` 必须和实际地址一致，否则请求会 404。

## 请用户自己写入密钥

请他在项目目录、在自己的终端里依次运行。每条都会停下来等输入，输入时屏幕不显示字符，这是正常的。你不要代跑。

```bash
pnpm exec wrangler secret put STEAM_WEB_API_KEY
pnpm exec wrangler secret put STEAM_ID
pnpm exec wrangler secret put MCP_ACCESS_TOKEN
```

Key 是 32 位十六进制，SteamID 是 17 位数字，访问令牌至少 32 个字符且没有空格。等他说三个都成功了再继续。不要 `git commit`，除非他明确要求保存 `wrangler.jsonc` 里的名字、地址和 KV id。即使提交，也不能包含密钥，也不要推到别人的仓库。

## 检查部署

只做不带密钥的请求。把主机换成实际地址：

```bash
curl -fsS "https://<主机>/"
curl -sS -o /dev/null -w "%{http_code}\n" -X POST "https://<主机>/mcp" -H "Content-Type: application/json" -H "Accept: application/json, text/event-stream" -d '{}'
```

第一条应是 JSON，含 `"endpoint":"/mcp"` 和 `"auth":["bearer","oauth"]`。第二条应打印 `401`。不要加 `Authorization`。

可选：

```bash
curl -fsS "https://<主机>/.well-known/oauth-protected-resource/mcp"
```

其中的 `resource` 应等于 `https://<主机>/mcp`。

带密钥的调用留给连上的助手。请用户问：「按总时长列出我的前五款游戏」。

## 连到助手

端点是 `https://<主机>/mcp`。传输是 Streamable HTTP，响应是 JSON。`GET /mcp` 返回 405。只会旧版 SSE、不会先试 HTTP 的客户端连不上。

下面的界面步骤核对于 2026-12-12。页面和这里不一致时停下来，打开对应的官方文档对照，不要猜菜单名字。

用户若是把这份技能贴进某个助手的，先连当前这个助手。他没指定时，问他要用哪一个。可以连多个，令牌相同。

已有的配置文件可能含有别的密钥。不要把整个文件读进对话。文件已存在时，把要追加的段落交给用户自己粘贴。

### ChatGPT

- https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt
- https://developers.openai.com/plugins/deploy/connect-chatgpt
- https://developers.openai.com/plugins/build/auth

自定义 MCP 目前只在 ChatGPT 网页版的 Business、Enterprise、Edu 上提供。Business 只有管理员和所有者能添加。Enterprise/Edu 需要 Create plugins with MCPs 权限。不需要先开 Developer Mode。手机版不能添加。

1. 打开 Plugins。
2. 点加号，选 Add custom MCP server。
3. 填写名称。描述可以空着。
4. Connection 填 `https://<主机>/mcp`。用户没有自己的隧道时不要选 Tunnel。
5. 配置认证。帮助中心只写了 Configure authentication，没有固定控件名。这台服务器支持 OAuth 动态注册，也支持 Bearer。页面给 OAuth 就选 OAuth，不要填预先注册的客户端。页面给的是 API key 或 Bearer token 时，让用户把访问令牌贴进那个框，不要贴进和你的对话。
6. 勾选 I understand and want to continue。
7. 选 Create as a plugin。应能看到 `get_library`、`get_playtime`、`get_recent_games`、`get_achievements`。四个都是只读的。
8. 走 OAuth 时浏览器会打开 Worker 同意页。页面不要 Steam 密钥。用户点「允许只读访问」。页面 10 分钟内有效，且必须用发起连接的同一个浏览器。
9. 新开对话，输入 `@`，选中这个插件，再问试用问题。

服务器公布了 RFC 9207 的 `iss`，并允许这两个回调：`https://chatgpt.com/connector_platform_oauth_redirect`，以及 `https://chatgpt.com/connector/oauth/<callback_id>`。没有开启 CIMD。页面若在 CIMD 和 DCR 之间选择，选动态客户端注册。

### Claude（claude.ai 和 Claude Desktop）

- https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp
- https://claude.com/docs/connectors/custom/add-unlisted
- https://claude.com/docs/connectors/building/authentication

Claude 从 Anthropic 的服务器来连，所以必须是公网 HTTPS 的 443 端口。`workers.dev` 可以。Free、Pro、Max、Ultra、Team、Enterprise 都能用；Free 只能添加一个自定义连接器。帮助中心把逐步点击写在 Pro/Max 和 Team/Enterprise 下面。

个人方案按 Pro/Max 的路径。推荐 API key。

1. 打开 Customize，再打开 Connectors。
2. 点 + Add，再点 Add custom connector。
3. 填 `https://<主机>/mcp`，点 Continue。
4. 核对名称。
5. Sign-in method 选 API key。
6. 让用户把访问令牌贴进密钥框。Send as 选 Authorization: Bearer。这个选项会自己加上 `Bearer `，所以只贴令牌，不要再打 Bearer。
7. 点 Add。

Team 和 Enterprise：所有者到 Organization settings > Connectors，点 Add，悬停 Custom，选 Web，然后用同样的 URL 和 API key。成员再到 Customize > Connectors 点 Connect。

对话里点左下角 +，选 Connectors，打开这个连接器。

也可以用 OAuth。Sign-in method 选 OAuth，客户端选 Automatic registration (DCR)。不要选 Claude's OAuth client (CIMD)，这台服务器不公布 CIMD。已允许的回调是 `https://claude.ai/api/mcp/auth_callback`。用户在同意页点允许。

### Claude Code

- https://code.claude.com/docs/en/mcp
- https://code.claude.com/docs/en/mcp-quickstart

请用户把 `STEAM_MCP_TOKEN` 放进自己的 shell 配置，并让 Claude Code 的进程看得到。然后可以运行，单引号必须保留：

```bash
claude mcp add --transport http steam "https://<主机>/mcp" --header 'Authorization: Bearer ${STEAM_MCP_TOKEN}'
```

默认只对当前项目生效。每个项目都要就加上 `--scope user`。

运行 `claude mcp list`，状态应为 Connected。输出里如果出现令牌原文，不要复制进对话。不要把真实令牌写进 `--header`。配了 Authorization 头之后，Claude Code 不再走 OAuth。

OAuth 备选：不加 `--header`，添加 URL 后在 `claude` 里用 `/mcp` 登录。回调是 `http://127.0.0.1:<端口>/callback` 或 `http://localhost:<端口>/callback`，端口不固定，服务器接受任意端口。没开 CIMD，所以走 DCR。同意页会说明访问会回到本机程序。

### Grok

- API：https://docs.x.ai/developers/tools/remote-mcp （页面写明更新于 2026-12-09）。只支持 Streamable HTTP 和 SSE。`authorization` 的说明是 “A token that will be set in the Authorization header”，没有示例。按这句字面意思，填进去的字符串会原样成为 Authorization 头，所以应是 `Bearer ` 加上令牌。让用户写在他自己的请求配置里，从环境变量读取，不要发到对话里。这样如果收到 401，再让他改成只填令牌，仍然不要把值发给你。`allowed_tools` 可以只留 `get_library`、`get_playtime`、`get_recent_games`、`get_achievements`。
- 网页：https://docs.grok.com/grok/connectors （2026-10-10）。打开 https://grok.com/connectors ，点 New Connector，选 Custom，填 `https://<主机>/mcp`，按页面完成认证。这一页没有写认证框的字段名。出现 Header 时，名称是 `Authorization`，值由用户填 `Bearer ` 加令牌。页面若写明会自己加 Bearer，就只填令牌。说不清就停下来看页面。
- Business / Enterprise：https://docs.grok.com/grok/connector-management （2026-11-23）。管理员在 console.x.ai 进入团队的 Grok Business → Connectors，点 + Add Connector，选 Other，填同一个 URL。
- 桌面版：https://docs.grok.com/grok-bot/computer-and-apps （2026-12-09）。在 Connect apps 底部点 Add a custom connector。Type 选 Remote HTTPS，Server URL 填端点。HTTP headers 由用户加入 `Authorization` 和 `Bearer <令牌>`。OAuth Client ID 留空，服务器没有预先注册的客户端。点 Add plugin。
- 终端：https://docs.grok.com/build/features/mcp-servers （2026-11-23）。

```bash
grok mcp add --transport http steam "https://<主机>/mcp" --header 'Authorization: Bearer ${STEAM_MCP_TOKEN}'
```

单引号不要去掉。文档写明 Grok 会在 headers 里展开 `${VAR}`。也可以请用户把下面几行放进 `~/.grok/config.toml`：

```toml
[mcp_servers.steam]
url = "https://<主机>/mcp"
enabled = true

[mcp_servers.steam.headers]
Authorization = "Bearer ${STEAM_MCP_TOKEN}"
```

这些文档没有写出 Grok 的 OAuth 回调。不要假设它在允许列表里。用请求头连接。

### Codex

文档：https://developers.openai.com/codex/mcp

配置在 `~/.codex/config.toml`。受信项目也可以用项目里的 `.codex/config.toml`。请用户自己追加：

```toml
[mcp_servers.steam]
url = "https://<主机>/mcp"
bearer_token_env_var = "STEAM_MCP_TOKEN"
```

`bearer_token_env_var` 是环境变量的名字，不是令牌。文档称它为 bearer token，变量里放令牌本身，不要带 `Bearer ` 前缀。用户在启动 Codex 之前设置 `STEAM_MCP_TOKEN`。这篇文档的 `codex mcp add` 示例没有 bearer 参数，不要发明命令行开关。

IDE 扩展的路径是：齿轮菜单，MCP servers，Add server，名称自定，类型选 Streamable HTTP，URL 填端点，Save，再 Restart extension。文档没有说这个表单有单独的令牌框，令牌靠上面的 toml。

OAuth 备选：不设 bearer 变量，添加 URL 后运行：

```bash
codex mcp login steam --oauth-client-registration dcr
```

服务器不公布 CIMD，所以指定 `dcr`。回调是 `http://127.0.0.1/callback`，或 `http://127.0.0.1:<端口>/callback/<callback_id>`。没有浏览器时用 `codex mcp login steam --no-browser`。用户在浏览器打开终端印出的地址，再把完整跳转 URL 贴回那个终端。跳转 URL 里有授权码，不要贴进和你的对话。

终端界面用 `/mcp` 查看已连接的服务器。

### 其他远程客户端，包括 Cursor

Cursor 的文档是 https://cursor.com/docs/mcp 。这一页写的是 Agents 窗口的 `mcp.json`；它同时提到终端界面用 `config.toml` 和 `grok mcp add`。终端那一套按上面的 Grok 一节做。Cursor 用 `~/.cursor/mcp.json`，或项目里的 `.cursor/mcp.json`：

```json
{
  "mcpServers": {
    "steam": {
      "url": "https://<主机>/mcp",
      "headers": {
        "Authorization": "Bearer ${env:STEAM_MCP_TOKEN}"
      }
    }
  }
}
```

变量写法是 `${env:STEAM_MCP_TOKEN}`，不是 `${STEAM_MCP_TOKEN}`。远程服务器不能用 `envFile`。用户设好环境变量后重新打开 Cursor。不要把令牌写进 json。

同一页写了 OAuth，并给出两个回调，服务器都允许：

- `https://www.cursor.com/agents/mcp/oauth/callback`
- `http://localhost:8787/callback`

动态注册即可，不需要预先的 Client ID。注册时还可能带上 `cursor://anysphere.cursor-mcp/oauth/callback`。服务器允许把它登记在列表里，但不会把授权码送到这个私有协议地址。单人使用时优先用请求头。

其他客户端通用做法：

- URL 是 `https://<主机>/mcp`
- 传输是 Streamable HTTP。会先试 HTTP、失败再退回 SSE 的客户端可以用。只会 SSE、不发 POST 的客户端不行
- 请求头是 `Authorization: Bearer <访问令牌>`
- 不带令牌的 POST 返回 401，并带有受保护资源元数据。发现地址是 `/.well-known/oauth-protected-resource/mcp` 和 `/.well-known/oauth-authorization-server`
- OAuth 使用 PKCE S256，动态注册是 `POST /register`。范围 `read` 是必需的，另外支持 `offline_access` 以便刷新令牌。不支持 CIMD
- 回调不在允许列表时，注册返回 400。列表是：ChatGPT 的两个 `https://chatgpt.com/…` 地址、`https://claude.ai/api/mcp/auth_callback`、`https://www.cursor.com/agents/mcp/oauth/callback`，以及 `localhost`、`127.0.0.0/8`、`::1` 上路径为 `/callback` 或 `/callback/<id>` 的 http 地址。不在列表里的客户端用 Bearer

## 试一下

请用户在连上的助手里问：

- 按总时长列出我的前五款游戏
- 我过去两周玩了什么
- 列出这款游戏还没解锁的成就。先从游戏库结果里拿 AppID

时长的单位是分钟。

## 排错

- 404 并且正文提到 `PUBLIC_ORIGIN`：`wrangler.jsonc` 里的地址和实际主机不一致。改掉再部署。
- 客户端返回 401：环境变量没有进到那个进程，或者 `Bearer` 加了两次。Claude 的 Authorization: Bearer 选项会自己加前缀。
- 工具说还没有可用的 Steam 账户：三个 secret 没设好或格式不对。请用户重跑对应的 `wrangler secret put`。不要向他要值。
- 工具说没有可见的游戏记录，或 Steam 拒绝读取：游戏详情没公开，或 Key 不对。
- OAuth 注册返回 400：回调不在允许列表。改用 Bearer。
- 同意页提到 Cookie 或已过期：用同一个浏览器，在 10 分钟内重新点连接。
- Worker 名字被占用：改名、重新部署，再对新名字设置三个 secret。

做完后告诉用户端点 URL，以及连的是哪个客户端。不要复述令牌、Steam Key 或 SteamID。
