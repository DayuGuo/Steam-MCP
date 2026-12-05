import OAuthProvider, { AuthorizationError, authorizationErrorRedirect } from '@cloudflare/workers-oauth-provider';
import { mcpHandler } from './mcp.js';
import { games, SteamError } from './steam.js';

const escape = text => String(text).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const callbacks = /^https:\/\/chatgpt\.com\/(?:connector_platform_oauth_redirect|connector\/oauth\/[A-Za-z0-9_-]+)$/;

async function consent(request, env) {
  if (new URL(request.url).pathname !== '/authorize') return new Response(null, { status: 404 });
  const oauth = env.OAUTH_PROVIDER;
  if (request.method === 'GET') {
    const auth = await oauth.parseAuthRequest(request);
    if (auth.scope.some(s => !['offline_access','read'].includes(s))) return Response.redirect(authorizationErrorRedirect(auth, 'invalid_scope'), 302);
    if (!auth.scope.includes('read')) auth.scope.push('read');
    const details = await oauth.describeConsent(auth);
    const { handle, headers } = await oauth.beginConsent(auth);
    headers.set('Content-Type','text/html; charset=utf-8');
    headers.set('Cache-Control','no-store');
    headers.set('Referrer-Policy','no-referrer');
    headers.set('Content-Security-Policy',"default-src 'none'; form-action 'self' https://chatgpt.com; frame-ancestors 'none'; base-uri 'none'");
    return new Response(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>连接 Steam MCP</title>
<main><h1>连接 Steam 游戏库</h1><p>授权 ${escape(details.clientName)} 读取游戏库、时长、近期游戏和成就。完成后返回 ${escape(details.redirectHost)}。</p>
<p>本页为一次性授权，打开后 10 分钟内有效。准备好 SteamID64 和 Web API Key 后提交；若已超时，请回到 ChatGPT 的 Steam 插件重新点击连接。密钥随本次授权加密保存，用于调用 Valve API。</p>
<form action="/authorize" method="post"><input type="hidden" name="handle" value="${escape(handle)}">
<p><label>SteamID64（17 位）<br><input name="steamid" required pattern="[0-9]{17}" inputmode="numeric"></label> <a href="https://store.steampowered.com/account/" target="_blank" rel="noreferrer">查看我的 SteamID</a></p>
<p><label>个人 Steam Web API Key<br><input type="password" name="key" required pattern="[a-fA-F0-9]{32}" autocomplete="off"></label> <a href="https://steamcommunity.com/dev/apikey" target="_blank" rel="noreferrer">查看或注册 Key</a></p>
<button name="decision" value="approve">验证并允许只读访问</button> <button name="decision" value="deny" formnovalidate>取消</button></form></main></html>`, { headers });
  }
  if (request.method !== 'POST') return new Response(null, { status: 405 });
  const form = await request.formData();
  const handle = String(form.get('handle'));
  if (form.get('decision') !== 'approve') {
    const denial = await oauth.denyConsent(request, handle);
    return new Response(null, { status: 302, headers: denial.headers });
  }
  const approved = await oauth.approveConsent(request, handle);
  const steamid = String(form.get('steamid')).trim();
  const key = String(form.get('key')).trim();
  if (!/^\d{17}$/.test(steamid) || !/^[a-f\d]{32}$/i.test(key)) return new Response('SteamID64 或 Key 格式无效。请回到 ChatGPT 重新连接。', { status: 400 });
  try { await games({ steamid, key }); }
  catch (e) { return new Response((e instanceof SteamError ? e.message : 'Steam 暂时无法验证连接。') + ' 请回到 ChatGPT 重新连接。', { status: 400 }); }
  // A supplied SteamID selects the library visible to this key. It is not a login identity.
  const { redirectTo } = await oauth.completeAuthorization({ request: approved.request, userId: crypto.randomUUID(),
    metadata: {}, scope: approved.request.scope, props: { steamid, key } });
  approved.headers.set('Location', redirectTo);
  return new Response(null, { status: 302, headers: approved.headers });
}

const providers = new Map();
export default {
  fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.origin !== env.PUBLIC_ORIGIN) return new Response(null, { status: 404 });
    if (url.pathname === '/') return Response.json({ name: 'Steam MCP', endpoint: '/mcp', access: 'read-only' });
    if (!providers.has(url.origin)) providers.set(url.origin, new OAuthProvider({
      apiRoute: '/mcp', apiHandler: mcpHandler, defaultHandler: { async fetch(req, e) {
        try { return await consent(req, e); }
        catch (err) {
          if (!(err instanceof AuthorizationError)) throw err;
          if (err.redirectTo) return Response.redirect(err.redirectTo, 302);
          const restart = '请在同一浏览器打开 ChatGPT 的 Steam 插件，重新点击连接，并在 10 分钟内提交新页面。';
          const reason = {
            'This authorization was not started in this browser; start again': '浏览器未带回本次授权的 Cookie，可能已超时。',
            'This authorization belongs to a different browser session; start again': '此页面属于另一次浏览器会话。',
            'This authorization expired or was already used; start again': '这次授权已过期或已提交过。',
          }[err.description] ?? '这次授权请求无效。';
          return new Response(reason + restart, { status: 400, headers: { 'Cache-Control': 'no-store', 'Content-Type': 'text/plain; charset=utf-8' } });
        }
      } },
      authorizeEndpoint: '/authorize', tokenEndpoint: '/token', clientRegistrationEndpoint: '/register',
      clientIdMetadataDocumentEnabled: false, requiredScopes: ['read'], scopesSupported: ['read'],
      resourceMetadata: { resource: url.origin + '/mcp', resource_name: 'Steam' },
      clientRegistrationCallback({ clientMetadata }) {
        const uris = clientMetadata.redirect_uris;
        if (!Array.isArray(uris) || !uris.length || !uris.every(uri => typeof uri === 'string' && callbacks.test(uri))) {
          return { code: 'invalid_redirect_uri', description: 'Use the ChatGPT web OAuth callback.' };
        }
      },
    }));
    return providers.get(url.origin).fetch(request, env, ctx);
  },
};
