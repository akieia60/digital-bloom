// A K Command Center.
// GET  — returns the status snapshot the Mac mini uploads every minute
//        (~/.openclaw/work/command-center/collect_status.py → storage
//        ops/command-center/status.json, private bucket).
// POST — queues a command for the Mac mini ({ action: 'restart' | 'note' |
//        'board_add' | 'board_move', lane, text, card, column, detail }). The collector picks it up within a minute, carries it
//        out, and reports the result in the next snapshot.
// Token-gated like /api/admin/archive. Nothing here holds secrets, personal
// texts or customer details.
import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

// Must match the lane keys in collect_status.py and lane_watchdog.sh
const LANES = ['deuce', 'monique', 'aubrey', 'gam', 'linda', 'testlane', 'secplus', 'ak']; // 'ak' = A K herself (board cards)
const ACTIONS = ['restart', 'note', 'board_add', 'board_move'];
const COLUMNS = ['now', 'waiting', 'done'];
const SHORT_MAX = 300;
const NOTE_MAX = 2000;

function actorFromToken(token) {
  if (!token) return null;
  const map = {
    [process.env.ADMIN_TOKEN || '_disabled1_']: 'A K',
    [process.env.ADMIN_TOKEN_GAMBLE || '_disabled2_']: 'Gamble',
  };
  return map[token] || null;
}

async function queueCommand(supabase, actor, body) {
  const action = String(body.action || '');
  const lane = String(body.lane || '');
  const text = String(body.text || '').trim();
  if (!ACTIONS.includes(action)) return { status: 400, json: { error: 'Unknown action' } };
  // 'auto' = the smart job sorter on the Mac picks the lane (notes only)
  if (action !== 'board_move' && !LANES.includes(lane) && !(action === 'note' && lane === 'auto')) return { status: 400, json: { error: 'Unknown lane' } };
  if ((action === 'note' || action === 'board_add') && !text) return { status: 400, json: { error: 'Write something first' } };
  if (text.length > (action === 'note' ? NOTE_MAX : SHORT_MAX)) return { status: 400, json: { error: 'That is too long' } };

  // Mission Board moves: card id + column, and the reason the board requires
  const card = parseInt(body.card, 10);
  const column = String(body.column || '');
  const detail = String(body.detail || '').trim().slice(0, SHORT_MAX);
  if (action === 'board_move') {
    if (!Number.isInteger(card) || card < 1) return { status: 400, json: { error: 'Unknown card' } };
    if (!COLUMNS.includes(column)) return { status: 400, json: { error: 'Unknown column' } };
    if (column === 'waiting' && !detail) return { status: 400, json: { error: 'Say what it is waiting on' } };
    if (column === 'done' && !detail) return { status: 400, json: { error: 'Say how you checked it is done' } };
  }

  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const command = { id, action, lane, text: ['note', 'board_add'].includes(action) ? text : '', actor, queued_at: new Date().toISOString(),
    ...(action === 'board_move' ? { card, column, detail } : {}) };
  const { error } = await supabase.storage
    .from('ops')
    .upload(`command-center/commands/${id}.json`, JSON.stringify(command), { contentType: 'application/json', upsert: false });
  if (error) return { status: 500, json: { error: 'Could not queue the command' } };
  return { status: 202, json: { ok: true, id } };
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!['GET', 'POST'].includes(req.method)) return res.status(405).json({ error: 'GET or POST only' });
  if (!process.env.ADMIN_TOKEN) return res.status(500).json({ error: 'ADMIN_TOKEN not configured' });
  const actor = actorFromToken(req.query.token);
  if (!actor) return res.status(401).json({ error: 'Unauthorized' });

  const supabase = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

  if (req.method === 'POST') {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const out = await queueCommand(supabase, actor, body);
    return res.status(out.status).json(out.json);
  }

  const { data, error } = await supabase.storage.from('ops').download('command-center/status.json');
  if (error || !data) return res.status(503).json({ error: 'No status yet. The Mac mini may be offline.' });
  try {
    const status = JSON.parse(await data.text());
    const ageSec = Math.round((Date.now() - Date.parse(status.generated_at)) / 1000);
    return res.status(200).json({ actor, age_seconds: ageSec, ...status });
  } catch (e) {
    return res.status(500).json({ error: 'Status file is unreadable' });
  }
}
