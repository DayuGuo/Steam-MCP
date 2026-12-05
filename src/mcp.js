import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { z } from 'zod';
import { games, achievements, pageOf, SteamError } from './steam.js';

const page = { offset: z.number().int().nonnegative().default(0), limit: z.number().int().min(1).max(100).default(25) };
const appid = z.number().int().min(1).max(4294967295);

export const mcpHandler = {
  async fetch(request, env, ctx) {
    if (new URL(request.url).pathname !== '/mcp') return new Response(null, { status: 404 });
    if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
    const origin = request.headers.get('Origin');
    if (origin && ![env.PUBLIC_ORIGIN, 'https://chatgpt.com'].includes(origin)) return new Response(null, { status: 403 });
    const server = new McpServer({ name: 'Steam', version: '0.1.0' }, { instructions: '只读 Steam。时长字段以分钟为单位，null 表示未返回。近期记录为过去两周。使用游戏库中的 AppID 查成就。' });
    const auth = ctx.props;
    function tool(name, title, description, inputSchema, run) {
      server.registerTool(name, { title, description, inputSchema,
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
        _meta: { securitySchemes: [{ type: 'oauth2', scopes: ['read'] }] },
      }, async args => {
        try { return { content: [{ type: 'text', text: JSON.stringify(await run(args)) }] }; }
        catch (e) { return { isError: true, content: [{ type: 'text', text: e instanceof SteamError ? e.message : 'Steam 暂时未返回有效数据。' }] }; }
      });
    }
    tool('get_library', '读取游戏库', '列出我的 Steam 游戏，可按游戏名筛选，返回 AppID 和累计时长。', { ...page, query: z.string().trim().max(200).optional() }, async p => {
      const all = await games(auth);
      const query = p.query?.toLowerCase() ?? '';
      return pageOf(all.filter(g => !query || g.name?.toLowerCase().includes(query)), p);
    });
    tool('get_playtime', '读取游玩时长', '按累计分钟排序，可指定一个 AppID。汇总覆盖 Steam 返回了时长的游戏。', { ...page, appid: appid.optional() }, async p => {
      const rows = (await games(auth)).filter(g => !p.appid || g.appid === p.appid);
      rows.sort((a, b) => (b.minutes_total ?? -1) - (a.minutes_total ?? -1));
      const known = rows.filter(g => g.minutes_total !== null);
      return { reported_games: known.length, reported_minutes: known.length ? known.reduce((n,g) => n + g.minutes_total, 0) : null, ...pageOf(rows, p) };
    });
    tool('get_recent_games', '读取最近玩的游戏', '列出过去两周玩过的游戏、近两周和累计游玩分钟数。', page, async p => pageOf(await games(auth, true), p));
    tool('get_achievements', '读取游戏成就', '按 AppID 读取成就、解锁时间和完成数量，可筛选已解锁或未解锁。', {
      ...page, appid, status: z.enum(['all','unlocked','locked']).default('all'),
    }, p => achievements(auth, p));
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    await server.connect(transport);
    return transport.handleRequest(request);
  },
};
