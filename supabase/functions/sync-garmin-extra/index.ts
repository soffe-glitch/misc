// Supabase Edge Function: sync-garmin-extra
// Henter det, sync-garmin-official ikke har med, fra Garmins OFFICIELLE personlige API – så det ikke afhænger af, at Mac'en er tændt:
//   vægt + kropssammensætning (Index S2)  -> garmin_weighins  (DB-trigger spejler til weighins/body_comp)
//   Lifestyle Logging                      -> garmin_lifestyle
//   Women's Health-dagslog (spotting m.m.) -> garmin_cycle_log
//   træningsparathed og kondital          -> garmin_daily (kun felter der har en værdi)
// Adgang: ejeren (login-token) eller det planlagte job (x-cron-secret). verify_jwt er slået fra, fordi funktionen selv tjekker.
// Parametre: ?days=14 (vægt) &ldays=5 (lifestyle/cyklus) &probe=1 (kun statuskoder og feltnavne, ingen værdier, intet gemmes)
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-cron-secret" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });
const GARMIN = "https://personal.connectapi.garmin.com";
const TOKEN_PATH = "/personalapitoken-service/personal-api/personal-api-key/token";
// deno-lint-ignore no-explicit-any
type Any = any;

function safeEq(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
function cphToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Copenhagen", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}
function addDays(iso: string, n: number) { const d = new Date(iso + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
// feltnavne uden værdier (til probe)
function shape(v: Any, depth = 0): Any {
  if (v === null || v === undefined) return null;
  if (Array.isArray(v)) return v.length ? [shape(v[0], depth + 1), `x${v.length}`] : [];
  if (typeof v === "object") { if (depth > 3) return "{…}"; const o: Record<string, Any> = {}; for (const k of Object.keys(v).slice(0, 40)) o[k] = shape(v[k], depth + 1); return o; }
  return typeof v;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const SB = Deno.env.get("SUPABASE_URL")!, KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const H = { apikey: KEY, Authorization: "Bearer " + KEY, "Content-Type": "application/json" };
  try {
    const cr = await fetch(`${SB}/rest/v1/private_config?select=key,value,updated_at&key=in.(owner_uid,cron_secret,garmin_personal_api_key,garmin_relay_token)`, { headers: H });
    const cfg: Record<string, string> = {}, cfgAt: Record<string, string> = {}; for (const r of (await cr.json()) as Any[]) { cfg[r.key] = r.value; cfgAt[r.key] = r.updated_at; }
    let ok = false;
    const cron = req.headers.get("x-cron-secret") || "";
    if (cron && cfg.cron_secret && safeEq(cron, cfg.cron_secret)) ok = true;
    else {
      const tok = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
      if (tok && cfg.owner_uid) { const ur = await fetch(`${SB}/auth/v1/user`, { headers: { apikey: KEY, Authorization: "Bearer " + tok } }); if (ur.ok) { const u = await ur.json(); ok = !!u && u.id === cfg.owner_uid; } }
    }
    if (!ok) return json({ ok: false, error: "ikke logget ind" }, 401);
    const gkey = (cfg.garmin_personal_api_key || "").trim();
    if (!gkey) return json({ ok: false, error: "no_key" });

    const tr = await fetch(GARMIN + TOKEN_PATH, { method: "POST", headers: { Accept: "*/*", Authorization: "ApiKey " + gkey } });
    let token = "", via = "server";
    if (tr.ok) token = (await tr.text()).trim();
    else {
      await tr.text();
      // Garmin afviser billet-udstedelse fra cloud-IP'er (forum CIQQA-4964): brug billetten Mac'en har hentet hjemmefra (gælder 24 t)
      const age = cfgAt.garmin_relay_token ? Date.now() - Date.parse(cfgAt.garmin_relay_token) : Infinity;
      if (tr.status !== 401 && tr.status !== 403 && cfg.garmin_relay_token && age < 23 * 3600e3) { token = cfg.garmin_relay_token.trim(); via = "mac"; }
      else return json({ ok: false, error: "token", status: tr.status }, 502);
    }
    const gget = (path: string) => fetch(GARMIN + path, { headers: { Accept: "application/json", Authorization: "Bearer " + token } });

    const url = new URL(req.url);
    const days = Math.min(400, Math.max(1, +(url.searchParams.get("days") || 14)));
    const ldays = Math.min(60, Math.max(1, +(url.searchParams.get("ldays") || 5)));
    const end = cphToday(), start = addDays(end, -(days - 1));

    if (url.searchParams.get("probe") === "1") {
      const y = addDays(end, -1);
      const P: Record<string, string> = {
        vaegt: `/weight-service/weight/range/${addDays(end, -6)}/${end}?includeAll=true`,
        lifestyle: `/lifestylelogging-service/dailyLog/${y}`,
        cyklus: `/periodichealth-service/menstrualcycle/dayview/2026-11-11`,
        traeningsparathed: `/metrics-service/metrics/trainingreadiness/${end}`,
        kondital: `/metrics-service/metrics/maxmet/daily/${addDays(end, -3)}/${end}`,
        traeningsstatus: `/metrics-service/metrics/trainingstatus/aggregated/${end}`,
        respiration: `/wellness-service/wellness/daily/respiration/${y}`,
        spo2: `/wellness-service/wellness/daily/spo2/${y}`,
        konditionsalder: `/fitnessage-service/fitnessage/${end}`,
        udholdenhed: `/metrics-service/metrics/endurancescore?calendarDate=${end}`,
        bakke: `/metrics-service/metrics/hillscore?calendarDate=${end}`,
        rekorder: `/personalrecord-service/personalrecord/prs`,
        enheder: `/device-service/deviceregistration/devices`,
      };
      const out: Record<string, Any> = {};
      await Promise.all(Object.entries(P).map(async ([k, p]) => {
        try { const r = await gget(p); let s: Any = null; if (r.ok) { try { s = shape(await r.json()); } catch (_) { s = "ikke json"; } } else { await r.text(); } out[k] = { status: r.status, felter: s }; }
        catch (e) { out[k] = { status: "fejl", note: String((e as Error).message).slice(0, 80) }; }
      }));
      return json({ ok: true, probe: out });
    }

    const report: Record<string, Any> = { ok: true, status: {}, token_via: via };
    const upsert = async (table: string, pk: string, rows: Record<string, Any>[]) => {
      for (let i = 0; i < rows.length; i += 100) {
        const r = await fetch(`${SB}/rest/v1/${table}?on_conflict=${pk}`, { method: "POST", headers: { ...H, Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify(rows.slice(i, i + 100)) });
        if (!r.ok) throw new Error(`${table}: ${r.status} ${(await r.text()).slice(0, 200)}`);
      }
    };
    const now = () => new Date().toISOString();

    // ---- vægt + kropssammensætning (Garmin gemmer gram; 'date' er lokal tid som UTC-millisekunder) ----
    try {
      const kg = (v: Any) => (v == null ? null : Math.round(v / 10) / 100);
      const rows: Record<string, Any>[] = [];
      for (let a = start; a <= end; a = addDays(a, 90)) {
        const b = addDays(a, 89) < end ? addDays(a, 89) : end;
        const r = await gget(`/weight-service/weight/range/${a}/${b}?includeAll=true`); report.status.vaegt = r.status;
        if (!r.ok) { await r.text(); break; }
        const j = await r.json();
        for (const day of (j.dailyWeightSummaries || [])) for (const m of (day.allWeightMetrics || [])) {
          if (!m.samplePk || !m.weight) continue;
          const loc = new Date(m.date).toISOString().slice(0, 19);
          rows.push({ sample_pk: m.samplePk, log_date: m.calendarDate || loc.slice(0, 10), ts_local: loc, weight_kg: kg(m.weight), bmi: m.bmi ?? null,
            fat_pct: m.bodyFat ?? null, water_pct: m.bodyWater ?? null, bone_kg: kg(m.boneMass), muscle_kg: kg(m.muscleMass),
            visceral_fat: m.visceralFat ?? null, physique_rating: m.physiqueRating ?? null, metabolic_age: m.metabolicAge ?? null,
            source_type: m.sourceType ?? null, raw: m, updated_at: now() });
        }
      }
      await upsert("garmin_weighins", "sample_pk", rows); report.vaegt = rows.length;
    } catch (e) { report.vaegt_fejl = String((e as Error).message).slice(0, 200); }

    // ---- Lifestyle Logging + cyklus-log, dag for dag ----
    const lrows: Record<string, Any>[] = [], crows: Record<string, Any>[] = [];
    for (let i = 0; i < ldays; i++) {
      const d = addDays(end, -i);
      try {
        const r = await gget(`/lifestylelogging-service/dailyLog/${d}`); report.status.lifestyle = r.status;
        if (r.ok) { const j = await r.json();
          for (const b of (j.dailyLogsReport || [])) { if (!b.logStatus) continue;
            const det = (b.details || []).filter((x: Any) => x.amount);
            lrows.push({ log_date: d, behaviour_id: b.behaviourId, name: b.name, category: b.category ?? null, status: b.logStatus,
              amount: det.length ? det.reduce((s: number, x: Any) => s + x.amount, 0) : null, details: det.length ? det : null, updated_at: now() }); } }
        else await r.text();
      } catch (_) { /* næste dag */ }
      try {
        const r = await gget(`/periodichealth-service/menstrualcycle/dayview/${d}`); report.status.cyklus = r.status;
        if (r.ok) { const txt = await r.text(); const j = txt ? JSON.parse(txt) : {}; const log = (j && j.dayLog) || {};
          if (["discharge", "flow", "symptoms", "moods", "notes"].some((k) => log[k] && (!Array.isArray(log[k]) || log[k].length)))
            crows.push({ log_date: d, discharge: log.discharge ?? null, flow: log.flow ?? null, symptoms: log.symptoms ?? null, moods: log.moods ?? null, notes: log.notes ?? null, raw: log, updated_at: now() }); }
        else await r.text();
      } catch (_) { /* næste dag */ }
    }
    try { await upsert("garmin_lifestyle", "log_date,behaviour_id", lrows); report.lifestyle = lrows.length; } catch (e) { report.lifestyle_fejl = String((e as Error).message).slice(0, 200); }
    try { await upsert("garmin_cycle_log", "log_date", crows); report.cyklus = crows.length; } catch (e) { report.cyklus_fejl = String((e as Error).message).slice(0, 200); }

    await upsert("garmin_misc", "kind", [{ kind: "extra_sync_status", data: { ...report, at: now() }, updated_at: now() }]);
    return json(report);
  } catch (e) {
    return json({ ok: false, error: String((e as Error).message || e).slice(0, 300) }, 500);
  }
});
