import OAuthProvider, { AuthorizationError, authorizationErrorRedirect } from '@cloudflare/workers-oauth-provider';
import { mcpHandler } from './mcp.js';
import { accountFromEnv, games, SteamError } from './steam.js';

const escape = text => String(text).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const formPolicy = "default-src 'none'; form-action 'self' https://chatgpt.com https://claude.ai https://www.cursor.com http://localhost:* http://127.0.0.1:*; frame-ancestors 'none'; base-uri 'none'";
const restart = '请回到发起连接的应用，重新点击连接，并在 10 分钟内提交新页面。';

// Documented MCP callbacks only (checked 2026-12-12). Bearer clients do not use this list.
function redirectAllowed(uri) {
  if (typeof uri !== 'string' || uri.length > 2000 || /[\s\\@]/.test(uri)) return false;
  let url;
  try { url = new URL(uri); } catch { return false; }
  if (url.username || url.password || url.search || url.hash) return false;
  if (url.origin === 'https://chatgpt.com') {
    return url.pathname === '/connector_platform_oauth_redirect' || /^\/connector\/oauth\/[A-Za-z0-9_-]+$/.test(url.pathname);
  }
  if (url.origin === 'https://claude.ai' && url.pathname === '/api/mcp/auth_callback') return true;
  if (url.origin === 'https://www.cursor.com' && url.pathname === '/agents/mcp/oauth/callback') return true;
  if (url.protocol === 'cursor:' && url.hostname === 'anysphere.cursor-mcp' && url.pathname === '/oauth/callback') return true;
  if (url.protocol !== 'http:') return false;
  const host = url.hostname.toLowerCase();
  const ipv4 = /^127\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  const loopback = host === 'localhost' || host === '::1' || host === '[::1]'
    || (ipv4 !== null && ipv4.slice(1).every(part => Number(part) <= 255));
  return loopback && (url.pathname === '/callback' || /^\/callback\/[A-Za-z0-9_-]+$/.test(url.pathname));
}

function configuredOrigin(env) {
  try {
    const configured = new URL(env.PUBLIC_ORIGIN);
    if (configured.username || configured.password || configured.search || configured.hash || configured.pathname !== '/') return '';
    return configured.origin;
  } catch { return ''; }
}

async function ownerAuthorized(request, env) {
  const secret = typeof env.MCP_ACCESS_TOKEN === 'string' ? env.MCP_ACCESS_TOKEN.trim() : '';
  const presented = /^Bearer ([!-~]{32,512})$/i.exec(request.headers.get('Authorization') ?? '')?.[1] ?? '';
  // An unset, blank, or short secret must fail before any compare. Two empty values would otherwise hash equal.
  if (secret.length < 32 || !presented) return false;
  const encoded = new TextEncoder();
  const [got, want] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoded.encode(presented)),
    crypto.subtle.digest('SHA-256', encoded.encode(secret)),
  ]);
  const actual = new Uint8Array(got);
  const expected = new Uint8Array(want);
  let diff = actual.length ^ expected.length;
  for (let i = 0; i < actual.length; i++) diff |= actual[i] ^ expected[i];
  return diff === 0;
}

function text(body, status) {
  return new Response(body, { status, headers: { 'Cache-Control': 'no-store', 'Content-Type': 'text/plain; charset=utf-8' } });
}

async function consent(request, env) {
  if (new URL(request.url).pathname !== '/authorize') return new Response(null, { status: 404 });
  const oauth = env.OAUTH_PROVIDER;
  if (request.method === 'GET') {
    const auth = await oauth.parseAuthRequest(request);
    if (auth.scope.some(s => !['offline_access', 'read'].includes(s))) return Response.redirect(authorizationErrorRedirect(auth, 'invalid_scope'), 302);
    if (!redirectAllowed(auth.redirectUri)) return text('这个客户端的回调地址不在允许列表里。', 400);
    if (!auth.scope.includes('read')) auth.scope.push('read');
    const details = await oauth.describeConsent(auth);
    const { handle, headers } = await oauth.beginConsent(auth);
    headers.set('Content-Type', 'text/html; charset=utf-8');
    headers.set('Cache-Control', 'no-store');
    headers.set('Referrer-Policy', 'no-referrer');
    headers.set('Content-Security-Policy', formPolicy);
    const loopback = details.redirectIsLoopback
      ? '<p><strong>这次会把访问交回你电脑上的程序。</strong>只有在你刚刚从本机客户端发起连接时才继续。</p>'
      : '';
    return new Response(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>连接 Steam MCP</title>
<main><h1>连接 Steam 游戏库</h1><p>授权 ${escape(details.clientName)} 只读游戏库、时长、近期游戏和成就。完成后返回 ${escape(details.redirectHost)}。</p>
${loopback}<p>读取的是这台 Worker 上已经配置的 Steam 账户。本页不收集密钥。打开后 10 分钟内有效。</p>
<form action="/authorize" method="post"><input type="hidden" name="handle" value="${escape(handle)}">
<button name="decision" value="approve">允许只读访问</button> <button name="decision" value="deny" formnovalidate>取消</button></form></main></html>`, { headers });
  }
  if (request.method !== 'POST') return new Response(null, { status: 405 });
  const form = await request.formData();
  const handle = String(form.get('handle'));
  if (form.get('decision') !== 'approve') {
    const denial = await oauth.denyConsent(request, handle);
    return new Response(null, { status: 302, headers: denial.headers });
  }
  // Confirm the browser session before calling Steam. Otherwise anyone can POST here and spend the owner's API quota.
  const approved = await oauth.approveConsent(request, handle);
  try { await games(accountFromEnv(env)); }
  catch (e) { return text((e instanceof SteamError ? e.message : 'Steam 暂时无法验证连接。') + ' 请回到发起连接的应用重新连接。', 400); }
  const { redirectTo } = await oauth.completeAuthorization({
    request: approved.request, userId: crypto.randomUUID(), metadata: {}, scope: approved.request.scope, props: {},
  });
  approved.headers.set('Location', redirectTo);
  return new Response(null, { status: 302, headers: approved.headers });
}

const providers = new Map();
export default {
  async fetch(request, env, ctx) {
    const origin = configuredOrigin(env);
    const url = new URL(request.url);
    if (!origin || url.origin !== origin) return text('请求的主机和 wrangler.jsonc 里的 PUBLIC_ORIGIN 不一致。请把它改成实际的 https 地址（不要路径、不要末尾斜杠），然后重新部署。', 404);
    if (url.pathname === '/') return Response.json({ name: 'Steam MCP', endpoint: '/mcp', access: 'read-only', auth: ['bearer', 'oauth'] });
    if (url.pathname === '/mcp' && await ownerAuthorized(request, env)) return mcpHandler.fetch(request, env, ctx);
    if (!providers.has(origin)) providers.set(origin, new OAuthProvider({
      apiRoute: '/mcp', apiHandler: mcpHandler, defaultHandler: { async fetch(req, e) {
        try { return await consent(req, e); }
        catch (err) {
          if (!(err instanceof AuthorizationError)) throw err;
          if (err.redirectTo) return Response.redirect(err.redirectTo, 302);
          const reason = {
            'This authorization was not started in this browser; start again': '浏览器未带回本次授权的 Cookie，可能已超时。',
            'This authorization belongs to a different browser session; start again': '此页面属于另一次浏览器会话。',
            'This authorization expired or was already used; start again': '这次授权已过期或已提交过。',
          }[err.description] ?? '这次授权请求无效。';
          return text(reason + restart, 400);
        }
      } },
      authorizeEndpoint: '/authorize', tokenEndpoint: '/token', clientRegistrationEndpoint: '/register',
      clientIdMetadataDocumentEnabled: false, requiredScopes: ['read'], scopesSupported: ['read', 'offline_access'],
      resourceMetadata: { resource: origin + '/mcp', resource_name: 'Steam' },
      clientRegistrationCallback({ clientMetadata }) {
        const uris = clientMetadata.redirect_uris;
        if (!Array.isArray(uris) || !uris.length || !uris.every(item => redirectAllowed(item))) {
          return { code: 'invalid_redirect_uri', description: 'Redirect URI is not an allowlisted MCP client callback.' };
        }
      },
    }));
    return providers.get(origin).fetch(request, env, ctx);
  },
};
