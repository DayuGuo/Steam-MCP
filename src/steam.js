export class SteamError extends Error {}

export function accountFromEnv(env) {
  const steamid = typeof env?.STEAM_ID === 'string' ? env.STEAM_ID.trim() : '';
  const key = typeof env?.STEAM_WEB_API_KEY === 'string' ? env.STEAM_WEB_API_KEY.trim() : '';
  if (!/^\d{17}$/.test(steamid) || !/^[a-f\d]{32}$/i.test(key)) {
    throw new SteamError('Worker 还没有可用的 Steam 账户。请在自己的终端用 wrangler secret put 设置 STEAM_ID 和 STEAM_WEB_API_KEY，不要把密钥发给助手。');
  }
  return { steamid, key };
}

export async function steamRequest({ steamid, key }, endpoint, params = {}) {
  const url = new URL(endpoint, 'https://api.steampowered.com');
  const args = { steamid, ...params };
  if (endpoint.startsWith('/IPlayerService/')) url.searchParams.set('input_json', JSON.stringify(args));
  else url.search = new URLSearchParams(args);
  let res;
  try {
    res = await fetch(url, { headers: { 'x-webapi-key': key }, redirect: 'manual', signal: AbortSignal.timeout(12000) });
  } catch { throw new SteamError('连接 Steam 超时或网络异常，请稍后重试。'); }
  if (!res.ok) {
    if ([401, 403].includes(res.status)) throw new SteamError('Steam 拒绝读取。请检查 Web API Key、游戏详情隐私设置及这款游戏的统计是否可见。');
    if (res.status === 429) throw new SteamError('Steam 暂时限制请求频率，请稍后重试。');
    throw new SteamError('Steam 请求失败（HTTP ' + res.status + '）。请核对 AppID 或稍后重试。');
  }
  return res.json();
}

export async function games(auth, recent = false) {
  const method = recent ? 'GetRecentlyPlayedGames' : 'GetOwnedGames';
  const parameters = recent ? {} : { include_appinfo: true, include_played_free_games: true };
  const { response } = await steamRequest(auth, '/IPlayerService/' + method + '/v1/', parameters);
  const count = recent ? response?.total_count : response?.game_count;
  if (!Array.isArray(response?.games) && count !== 0) {
    throw new SteamError('Steam 没有返回可见的游戏记录。请检查 SteamID64 和“游戏详情”的隐私设置。');
  }
  return (response.games ?? []).map(g => ({
    appid: g.appid, name: g.name, minutes_total: g.playtime_forever ?? null,
    minutes_2weeks: g.playtime_2weeks ?? null,
    last_played_utc: g.rtime_last_played > 0 ? new Date(g.rtime_last_played * 1000).toISOString() : null,
  }));
}

export function pageOf(rows, { offset, limit }) {
  return { total: rows.length, next_offset: offset + limit < rows.length ? offset + limit : null, items: rows.slice(offset, offset + limit) };
}

export async function achievements(auth, { appid, status, offset, limit }) {
  const { playerstats } = await steamRequest(auth, '/ISteamUserStats/GetPlayerAchievements/v1/', { appid, l: 'schinese' });
  if (!playerstats?.success || !Array.isArray(playerstats.achievements)) throw new SteamError('这款游戏没有可读取的成就数据，可能未提供成就或统计不可见。');
  const all = playerstats.achievements.map(a => ({ id: a.apiname, name: a.name || a.apiname,
    unlocked: a.achieved === 1, unlocked_utc: a.unlocktime > 0 ? new Date(a.unlocktime * 1000).toISOString() : null }));
  return { appid, game: playerstats.gameName, total_achievements: all.length, unlocked_count: all.filter(a => a.unlocked).length,
    ...pageOf(all.filter(a => status === 'all' || a.unlocked === (status === 'unlocked')), { offset, limit }) };
}
