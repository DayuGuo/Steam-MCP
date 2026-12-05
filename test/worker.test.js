import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

test('Steam OAuth and read-only MCP tools on workerd', async t => {
  const origin = 'https://steam.example';
  const callback = 'https://chatgpt.com/connector_platform_oauth_redirect';
  const steamid = '76561198000000001';
  const key = 'a'.repeat(32);
  let visible = true;
  const mf = new Miniflare(convertV4MiniflareOptions({
    modules: true, scriptPath: 'dist/worker.js', compatibilityDate: '2026-05-01', compatibilityFlags: ['nodejs_compat'],
    bindings: { PUBLIC_ORIGIN: origin }, kvNamespaces: ['OAUTH_KV'],
    outboundService: async req => {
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
  const resource = await (await send('/.well-known/oauth-protected-resource/mcp')).json();
  assert.equal(resource.resource, origin + '/mcp');
  const registered = await send('/register', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_name: 'Test ChatGPT client', redirect_uris: [callback], token_endpoint_auth_method: 'none' }) });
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
  const authorize = await send('/authorize?' + parameters);
  assert.equal(authorize.status, 200);
  assert.match(authorize.headers.get('Content-Security-Policy'), /form-action 'self' https:\/\/chatgpt\.com;/);
  const handle = (await authorize.text()).match(/name="handle" value="([^"]+)"/)[1];
  const cookies = r => r.headers.getSetCookie().map(s => s.split(';')[0]).join('; ');
  const missingCookie = await send('/authorize', { method: 'POST',
    body: new URLSearchParams({ handle, decision: 'approve' }) });
  assert.equal(missingCookie.status, 400);
  assert.match(await missingCookie.text(), /Cookie/);
  const accepted = await send('/authorize', { method: 'POST', headers: { Cookie: cookies(authorize), Origin: origin },
    body: new URLSearchParams({ handle, decision: 'approve', steamid, key }) });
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
  visible = false;
  assert.ok((await client.callTool({name:'get_library',arguments:{}})).isError);
});
