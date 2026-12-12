import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

test('Steam OAuth, bearer token, and read-only MCP tools on workerd', async t => {
  const origin = 'https://steam.example';
  const callback = 'https://chatgpt.com/connector_platform_oauth_redirect';
  const steamid = '76561198000000001';
  const key = 'a'.repeat(32);
  const owner = 'c'.repeat(32);
  let visible = true;
  let steamCalls = 0;
  const mf = new Miniflare(convertV4MiniflareOptions({
    modules: true, scriptPath: 'dist/worker.js', compatibilityDate: '2026-05-01', compatibilityFlags: ['nodejs_compat'],
    bindings: { PUBLIC_ORIGIN: origin, STEAM_ID: steamid, STEAM_WEB_API_KEY: key, MCP_ACCESS_TOKEN: owner }, kvNamespaces: ['OAUTH_KV'],
    outboundService: async req => {
      steamCalls += 1;
      const u = new URL(req.url);
      assert.equal(u.origin, 'https://api.steampowered.com');
      assert.equal(req.method, 'GET');
      assert.equal(req.headers.get('x-webapi-key'), key);
      assert.ok(!u.href.includes(key));
      if (u.pathname.startsWith('/IPlayerService/')) {
        assert.equal(JSON.parse(u.searchParams.get('input_json')).steamid, steamid);
        if (u.pathname.includes('GetRecentlyPlayedGames')) return Response.json({ response: { total_count: 0 } });
        assert.equal(u.pathname, '/IPlayerService/GetOwnedGames/v1/');
        return Response.json({ response: visible ? { game_count: 2, games: [{ appid: 10, name: 'Alpha', playtime_forever: 0 },
          { appid: 20, name: 'Beta', playtime_forever: 245 }] } : {} });
      }
      assert.equal(u.pathname, '/ISteamUserStats/GetPlayerAchievements/v1/');
      assert.equal(u.searchParams.get('appid'), '20');
      assert.equal(u.searchParams.get('steamid'), steamid);
      return Response.json({ playerstats: { success: true, gameName: 'Beta', achievements: [
        { apiname:'first', achieved:1, unlocktime: 10000 }, { apiname:'last', achieved:0, unlocktime: 0 }] } });
    },
  }));
  t.after(() => mf.dispose());
  const send = (path, init) => mf.dispatchFetch(new URL(path, origin).href, { ...init, redirect: 'manual' });
  const response = await send('/mcp', { method: 'POST' });
  assert.equal(response.status, 401);
  const wrongBearer = await send('/mcp', { method: 'POST', headers: { Authorization: 'Bearer ' + 'd'.repeat(32) } });
  assert.equal(wrongBearer.status, 401);
  assert.equal((await wrongBearer.text()).includes('d'.repeat(32)), false);
  const root = await (await send('/')).json();
  assert.deepEqual(root, { name: 'Steam MCP', endpoint: '/mcp', access: 'read-only', auth: ['bearer', 'oauth'] });
  const wrongHost = await mf.dispatchFetch('https://wrong.example/');
  assert.equal(wrongHost.status, 404);
  assert.match(await wrongHost.text(), /PUBLIC_ORIGIN/);
  const resource = await (await send('/.well-known/oauth-protected-resource/mcp')).json();
  assert.equal(resource.resource, origin + '/mcp');
  const metadata = await (await send('/.well-known/oauth-authorization-server')).json();
  assert.equal(metadata.authorization_response_iss_parameter_supported, true);
  assert.ok(metadata.scopes_supported.includes('read') && metadata.scopes_supported.includes('offline_access'));
  assert.notEqual(metadata.client_id_metadata_document_supported, true);
  const register = (name, uris) => send('/register', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_name: name, redirect_uris: uris, token_endpoint_auth_method: 'none' }) });
  assert.equal((await register('Evil', ['https://evil.example/callback'])).status, 400);
  assert.equal((await register('Mixed', ['https://claude.ai/api/mcp/auth_callback', 'https://evil.example/callback'])).status, 400);
  assert.equal((await register('Claude', ['https://claude.ai/api/mcp/auth_callback'])).status, 201);
  assert.equal((await register('Cursor', [
    'https://www.cursor.com/agents/mcp/oauth/callback',
    'http://localhost:8787/callback',
    'cursor://anysphere.cursor-mcp/oauth/callback',
  ])).status, 201);
  const loopback = await register('Loopback', ['http://127.0.0.1:3118/callback', 'http://localhost/callback']);
  assert.equal(loopback.status, 201);
  const registered = await register('Test ChatGPT client', [callback]);
  assert.equal(registered.status, 201);
  const { client_id } = await registered.json();
  const verifier = 'test-verifier-for-steam-authorization-code-flow-1234567';
  const parameters = new URLSearchParams({ client_id, redirect_uri: callback, response_type: 'code',
    resource: resource.resource, scope: 'read', state: 'test-client-state', code_challenge_method: 'S256',
    code_challenge: createHash('sha256').update(verifier).digest('base64url') });
  const unsupported = new URLSearchParams(parameters);
  unsupported.set('scope', 'unknown');
  const denied = await send('/authorize?' + unsupported);
  assert.equal(denied.status, 302);
  assert.equal(new URL(denied.headers.get('location')).searchParams.get('error'), 'invalid_scope');
  const loopClient = (await loopback.json()).client_id;
  const loopAuth = await send('/authorize?' + new URLSearchParams({ client_id: loopClient, redirect_uri: 'http://127.0.0.1:4321/callback',
    response_type: 'code', resource: resource.resource, scope: 'read', state: 'loop', code_challenge_method: 'S256',
    code_challenge: createHash('sha256').update('loop-verifier-for-steam-authorization-code-flow-1234567').digest('base64url') }));
  const loopPage = await loopAuth.text();
  assert.equal(loopAuth.status, 200, loopPage);
  assert.match(loopPage, /电脑上的程序/);
  const authorize = await send('/authorize?' + parameters);
  assert.equal(authorize.status, 200);
  assert.match(authorize.headers.get('Content-Security-Policy'), /form-action 'self' https:\/\/chatgpt\.com https:\/\/claude\.ai https:\/\/www\.cursor\.com http:\/\/localhost:\* http:\/\/127\.0\.0\.1:\*;/);
  const page = await authorize.text();
  assert.equal(page.includes(key), false);
  assert.doesNotMatch(page, /name="key"|name="steamid"|type="password"|电脑上的程序/);
  const handle = page.match(/name="handle" value="([^"]+)"/)[1];
  const cookies = r => r.headers.getSetCookie().map(s => s.split(';')[0]).join('; ');
  const callsBefore = steamCalls;
  const missingCookie = await send('/authorize', { method: 'POST',
    body: new URLSearchParams({ handle, decision: 'approve' }) });
  assert.equal(steamCalls, callsBefore);
  assert.equal(missingCookie.status, 400);
  assert.match(await missingCookie.text(), /Cookie/);
  const accepted = await send('/authorize', { method: 'POST', headers: { Cookie: cookies(authorize), Origin: origin },
    body: new URLSearchParams({ handle, decision: 'approve', steamid: '76561198000000002', key: 'b'.repeat(32) }) });
  assert.equal(accepted.status, 302, await accepted.text());
  const back = new URL(accepted.headers.get('location'));
  assert.equal(back.origin, 'https://chatgpt.com');
  assert.equal(back.searchParams.get('state'), 'test-client-state');
  const exchange = await send('/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', client_id,
    code: back.searchParams.get('code'), code_verifier: verifier, redirect_uri: callback, resource: resource.resource }) });
  const tokens = await exchange.json();
  assert.ok(tokens.access_token);
  const transport = new StreamableHTTPClientTransport(new URL(resource.resource), {
    requestInit: { headers: { Authorization: 'Bearer ' + tokens.access_token } },
    fetch: (url, init) => send(String(url), init),
  });
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(transport);
  t.after(() => client.close());
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(x => x.name).sort(), ['get_achievements','get_library','get_playtime','get_recent_games']);
  assert.ok(tools.every(x => x.annotations.readOnlyHint && !x.annotations.destructiveHint));
  const call = async (name, args) => {
    const r = await client.callTool({ name, arguments: args });
    assert.ok(!r.isError, r.content[0].text);
    return JSON.parse(r.content[0].text);
  };
  assert.equal((await call('get_library',{ query:'alp' })).items[0].appid,10);
  const time = await call('get_playtime',{limit:1});
  assert.deepEqual([time.reported_minutes,time.items[0].appid,time.next_offset],[245,20,1]);
  assert.equal((await call('get_recent_games',{})).total,0);
  const locked = await call('get_achievements',{appid:20,status:'locked'});
  assert.deepEqual([locked.unlocked_count,locked.total_achievements,locked.items[0].id],[1,2,'last']);
  const bearerTransport = new StreamableHTTPClientTransport(new URL(resource.resource), {
    requestInit: { headers: { Authorization: 'Bearer ' + owner } },
    fetch: (url, init) => send(String(url), init),
  });
  const bearer = new Client({ name: 'bearer', version: '1' });
  await bearer.connect(bearerTransport);
  t.after(() => bearer.close());
  const viaBearer = await bearer.callTool({ name: 'get_library', arguments: { query: 'alp' } });
  assert.ok(!viaBearer.isError, viaBearer.content[0].text);
  assert.equal(JSON.parse(viaBearer.content[0].text).items[0].appid, 10);
  assert.equal(viaBearer.content[0].text.includes(owner), false);
  assert.equal(viaBearer.content[0].text.includes(key), false);
  visible = false;
  assert.ok((await client.callTool({name:'get_library',arguments:{}})).isError);
});

test('missing or short owner token never authorizes', async () => {
  const origin = 'https://steam.example';
  const presented = 'e'.repeat(32);
  for (const token of [undefined, '', '   ', ' '.repeat(40), 'c'.repeat(31)]) {
    let steamCalls = 0;
    const bindings = { PUBLIC_ORIGIN: origin };
    if (token !== undefined) bindings.MCP_ACCESS_TOKEN = token;
    const mf = new Miniflare(convertV4MiniflareOptions({
      modules: true, scriptPath: 'dist/worker.js', compatibilityDate: '2026-05-01', compatibilityFlags: ['nodejs_compat'],
      bindings, kvNamespaces: ['OAUTH_KV'],
      outboundService: async () => { steamCalls += 1; return Response.json({}); },
    }));
    try {
      const send = (init) => mf.dispatchFetch(origin + '/mcp', { method: 'POST', redirect: 'manual', ...init });
      const authed = await send({ headers: { Authorization: 'Bearer ' + presented } });
      assert.equal(authed.status, 401, JSON.stringify(token));
      assert.equal((await authed.text()).includes(presented), false);
      const shortHeader = await send({ headers: { Authorization: 'Bearer ' + 'c'.repeat(31) } });
      assert.equal(shortHeader.status, 401);
      const anonymous = await send();
      assert.equal(anonymous.status, 401);
      assert.equal(steamCalls, 0, JSON.stringify(token));
    } finally {
      await mf.dispose();
    }
  }
});
