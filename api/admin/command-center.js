// A K Command Center — returns the status snapshot the Mac mini uploads every
// 2 minutes (~/.openclaw/work/command-center/collect_status.py →
// storage ops/command-center/status.json, private bucket). Token-gated like
// /api/admin/archive. The snapshot holds no secrets, personal texts or
// customer details.
import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

function actorFromToken(token) {
  if (!token) return null;
  const map = {
    [process.env.ADMIN_TOKEN || '_disabled1_']: 'A K',
    [process.env.ADMIN_TOKEN_GAMBLE || '_disabled2_']: 'Gamble',
  };
  return map[token] || null;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') return res.status(405).json({ error: 'GET only' });
  if (!process.env.ADMIN_TOKEN) return res.status(500).json({ error: 'ADMIN_TOKEN not configured' });
  const actor = actorFromToken(req.query.token);
  if (!actor) return res.status(401).json({ error: 'Unauthorized' });

  const supabase = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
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
