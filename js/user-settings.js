// conny-stocks · Inställningar som följer med mellan enheter: kassa och importdatum för portföljen, investerarprofilen,
// vilken CIO-analys nästa steg ska följa och om portföljen ska vägas in.
// Laddas av index.html som vanligt <script> i fast ordning – alla filer delar globalt
// scope. Kod som körs direkt vid laddning får bara använda det som redan definierats
// i tidigare filer; allt annat anropas först från init.js eller vid användning.
//
// Varje inställning är ett JSON-värde med en tidsstämpel. Den sparas alltid i webbläsaren och,
// inloggad, i Supabase-tabellen user_settings (supabase-user-settings.sql). Skiljer de sig åt gäller
// den nyaste. Utan tabellen fungerar allt, men bara i den här webbläsaren.

const USER_SETTINGS_LS = 'user_settings';
let userSettings = (() => { try { return JSON.parse(localStorage.getItem(USER_SETTINGS_LS)) || {}; } catch(e) { return {}; } })(); // { nyckel: { value, at } }
let userSettingsCloud = null; // null = utloggad eller inte provat · 'ok' · 'missing' = tabellen finns inte · 'error'

function saveUserSettingsLocal() { try { localStorage.setItem(USER_SETTINGS_LS, JSON.stringify(userSettings)); } catch(e) {} }
function getSetting(key, fallback) { const s = userSettings[key]; return s && s.value != null ? s.value : fallback; }
function setSetting(key, value) {
  userSettings[key] = { value, at: new Date().toISOString() };
  saveUserSettingsLocal();
  return pushSetting(key);
}

const settingsCloudState = error => !error ? 'ok'
  : /PGRST205|42P01/.test(error.code || '') || /user_settings/.test(error.message || '') ? 'missing' : 'error';

async function pushSetting(key) {
  if(!cloudEnabled || !sb || !currentUser) return;
  const s = userSettings[key];
  try {
    const { error } = await sb.from('user_settings').upsert({ user_id: currentUser.id, key, value: s.value,
      updated_at: s.at || new Date(0).toISOString() }, { onConflict: 'user_id,key' });
    userSettingsCloud = settingsCloudState(error);
  } catch(e) { userSettingsCloud = 'error'; }
}

// Vid inloggning: nyast gäller per nyckel, och det som bara finns här skickas upp. Ett värde utan
// tidsstämpel (från tiden före tabellen) räknas som äldst.
async function syncUserSettings() {
  if(!cloudEnabled || !sb || !currentUser) { userSettingsCloud = null; return; }
  try {
    const { data, error } = await sb.from('user_settings').select('key,value,updated_at');
    userSettingsCloud = settingsCloudState(error);
    if(error) return;
    const time = iso => Date.parse(iso) || 0;
    const cloud = new Map((data || []).map(r => [r.key, r]));
    for(const [key, r] of cloud) {
      const mine = userSettings[key];
      if(!mine || time(r.updated_at) >= time(mine.at)) userSettings[key] = { value: r.value, at: r.updated_at };
      else await pushSetting(key);
    }
    for(const key of Object.keys(userSettings)) if(!cloud.has(key)) await pushSetting(key);
    saveUserSettingsLocal();
  } catch(e) { userSettingsCloud = 'error'; }
}

// Raden som förklarar varför något bara finns här, eller '' när allt är sparat i molnet.
function settingsCloudNote(what) {
  if(!currentUser) return `${what} sparas i den här webbläsaren. Logga in så följer de med till dina andra enheter.`;
  if(userSettingsCloud === 'missing') return `${what} sparas bara i den här webbläsaren. Kör supabase-user-settings.sql i Supabase → SQL Editor så sparas de i molnet.`;
  return '';
}
