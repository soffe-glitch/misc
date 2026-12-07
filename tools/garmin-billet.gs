// Garmin-billet-relæ i Google Apps Script (erstatter Mac'en).
// Garmin afviser billet-udstedelse fra cloud-servere som Supabase, men ikke fra Google.
// Scriptet henter billetten og gemmer den i Supabase, hvor Synk-funktionerne læser den.
//
// Opsætning (én gang):
// 1. Projektindstillinger (tandhjul) > Scriptegenskaber > tilføj RELAY_SECRET = værdien fra private_config.garmin_relay_secret
// 2. Kør hentBillet én gang (giv adgang, når Google spørger) – loggen skal sige "OK".
// 3. Kør opretTrigger én gang – så kører hentBillet hver 6. time.

const SB = "https://kphfvznawqcslkubdsyy.supabase.co";
const SB_KEY = "sb_publishable_7WZMOKUchp-1zkET6-blSA_cVhrj_Lv"; // offentlig nøgle (samme som dashboardet bruger)
const TOKEN_URL = "https://personal.connectapi.garmin.com/personalapitoken-service/personal-api/personal-api-key/token";

function rpc_(fn, body) {
  return UrlFetchApp.fetch(SB + "/rest/v1/rpc/" + fn, {
    method: "post", contentType: "application/json", muteHttpExceptions: true,
    headers: { apikey: SB_KEY, Authorization: "Bearer " + SB_KEY },
    payload: JSON.stringify(body),
  });
}

function hentBillet() {
  const secret = PropertiesService.getScriptProperties().getProperty("RELAY_SECRET");
  if (!secret) throw new Error("Mangler scriptegenskaben RELAY_SECRET");
  const k = rpc_("garmin_relay_key", { p_secret: secret });
  if (k.getResponseCode() !== 200) throw new Error("Kunne ikke hente nøglen (" + k.getResponseCode() + ")");
  const key = String(JSON.parse(k.getContentText()) || "").trim();
  if (!key) throw new Error("Ingen Garmin-nøgle i databasen");
  const t = UrlFetchApp.fetch(TOKEN_URL, { method: "post", muteHttpExceptions: true, headers: { Accept: "*/*", Authorization: "ApiKey " + key } });
  if (t.getResponseCode() !== 200) throw new Error("Garmin svarede " + t.getResponseCode() + " på billet");
  const s = rpc_("garmin_relay_store", { p_secret: secret, p_token: t.getContentText().trim() });
  if (s.getResponseCode() !== 200 && s.getResponseCode() !== 204) throw new Error("Kunne ikke gemme billetten (" + s.getResponseCode() + ")");
  Logger.log("OK, ny Garmin-billet gemt");
}

function opretTrigger() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === "hentBillet").forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger("hentBillet").timeBased().everyHours(6).create();
  Logger.log("Trigger oprettet: hver 6. time");
}
