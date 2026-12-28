// absence-notify — Telegram messages about «Отпроситься» (agent's cabinet me.js ↔ CRM «Дисциплина», disc.js).
//   { act: 'new', uid }                  the agent has just sent a request → his manager, in JUMAVOY (secret TG_TOKEN)
//   { act: 'answer', uid, st, adv, by, time }  the manager decided → the agent, in the team's assistant bot (secret TEAM_TG_TOKEN)
// It decides nothing and changes no request: the request is the row the agent wrote into crm_inbox (kind 'agent', act 'absreq'), and
// the CRM of its owner applies it. The caller is checked by his login: only the agent who wrote the row / only the owner of the row.
// → { told: true | false }. Verify JWT is off (the login is checked here). Chat of the manager: TEAM_REPORT_CHAT, else the first of ALLOWED_USERS.
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import { inTime, toAgent, toManager, valid, withTime } from './text.ts';

const env = (k: string) => (Deno.env.get(k) ?? '').trim().replace(/^["']|["']$/g, '');
const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });
const SENT = 'sent-to-manager'; // crm_inbox.result until the CRM writes its own
const CRM = 'https://mital111222333.github.io/MitalCRM/#/disc';
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const reply = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

async function send(token: string, chat: string, text: string, button = false): Promise<boolean> {
  if (!token || !chat) return false;
  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(10000),
      body: JSON.stringify({ chat_id: chat, text, ...(button ? { reply_markup: { inline_keyboard: [[{ text: 'Ответить в CRM', url: CRM }]] } } : {}) }),
    });
    if (!r.ok) console.warn('telegram', r.status); await r.body?.cancel(); return r.ok;
  } catch { console.warn('telegram: no connection'); return false; } // the error text may hold the token
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (req.method !== 'POST') return reply({ error: 'POST only' }, 405);
  try {
    const { data: who } = await db.auth.getUser((req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, ''));
    if (!who?.user) return reply({ error: 'Войдите заново' }, 401);
    const b = await req.json().catch(() => ({})), uid = String(b.uid || '');
    if (!/^[\w-]{8,60}$/.test(uid)) return reply({ error: 'uid' }, 400);
    let find = db.from('crm_inbox').select('id, owner_id, payload, created_at, result').eq('kind', 'agent').eq('payload->>act', 'absreq').eq('payload->>uid', uid);
    find = b.act === 'answer' ? find.eq('owner_id', who.user.id) : find.eq('payload->>agent_id', who.user.id);
    const { data: rows, error } = await find.order('id').limit(1);
    if (error) throw error;
    const row = rows?.[0], q = row?.payload; if (!row || !valid(q)) return reply({ told: false, error: 'not found' }, 404);

    if (b.act === 'answer') {
      if (!['ok', 'no', 'seen'].includes(b.st)) return reply({ error: 'st' }, 400);
      const { data: chat } = await db.from('team_users').select('chat_id').eq('user_id', q.agent_id).maybeSingle();
      const by = /^\d{2}:\d{2}$/.test(String(b.by)) ? String(b.by) : '';
      return reply({ told: await send(env('TEAM_TG_TOKEN'), chat ? String(chat.chat_id) : '', toAgent(withTime(q, b.time), b.st, !!b.adv, by)) });
    }
    if (b.act !== 'new') return reply({ error: 'act' }, 400);
    // JUMAVOY is the admin's own bot: requests of another supervisor's agents are not sent there
    const { data: owner } = await db.from('profiles').select('role').eq('id', row.owner_id).maybeSingle();
    if (owner?.role !== 'admin') return reply({ told: false });
    // once per request: the row is claimed first, so a repeated call sends nothing
    const { data: mine } = await db.from('crm_inbox').update({ result: SENT }).eq('id', row.id).or(`result.is.null,result.neq.${SENT}`).select('id');
    if (!mine?.length) return reply({ told: true });
    const { data: cab } = await db.from('agent_cabinets').select('by:data->disc->>askBy').eq('agent_id', who.user.id).maybeSingle();
    const chat = env('TEAM_REPORT_CHAT') || env('ALLOWED_USERS').split(/[,\s]+/).filter(Boolean)[0] || '';
    const told = await send(env('TG_TOKEN'), chat, toManager(q, inTime(row.created_at, q.from, String((cab as { by?: string } | null)?.by ?? '21:00'))), true);
    if (!told) await db.from('crm_inbox').update({ result: row.result }).eq('id', row.id).eq('result', SENT);
    return reply({ told });
  } catch (e) { console.error('absence-notify', (e as Error).message); return reply({ told: false, error: 'Ошибка сервера' }, 500); }
});
