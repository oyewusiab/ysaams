function getLagosDate(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Lagos',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date())
}

interface ServerlessRequest {
  method?: string
  headers: Record<string, string | string[] | undefined>
}

interface ServerlessResponse {
  status: (code: number) => ServerlessResponse
  json: (payload: unknown) => void
}

function getHeader(req: ServerlessRequest, key: string): string | undefined {
  const val = req.headers[key] ?? req.headers[key.toLowerCase()]
  if (Array.isArray(val)) return val[0]
  return val
}

/**
 * Scheduled Dry-Run Only Data Retention Job (01:00 UTC = 02:00 Africa/Lagos).
 * Strictly executes dry-run impact analysis via rpc_run_data_retention_dry_run.
 * Never deletes production records while Directive 4 keeps live deletion disabled.
 */
export default async function handler(req: ServerlessRequest, res: ServerlessResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' })
  }

  const cronSecret = process.env.CRON_SECRET
  const authHeader = getHeader(req, 'authorization') || ''
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return res.status(401).json({ error: 'Unauthorized cron execution request.' })
  }

  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY

  if (!supabaseUrl || !serviceRoleKey) {
    return res.status(500).json({
      error: 'Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY environment variable.'
    })
  }

  const response = await fetch(`${supabaseUrl}/rest/v1/rpc/rpc_run_data_retention_dry_run`, {
    method: 'POST',
    headers: {
      apikey: serviceRoleKey,
      Authorization: `Bearer ${serviceRoleKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      p_trigger_source: 'vercel_cron',
      p_reference_time: new Date().toISOString()
    })
  })

  if (!response.ok) {
    const errText = await response.text().catch(() => 'Unknown RPC error')
    return res.status(500).json({
      ok: false,
      mode: 'dry_run_only',
      lagosDate: getLagosDate(),
      error: errText
    })
  }

  const dryRunReport = await response.json()
  return res.status(200).json({
    ok: true,
    mode: 'dry_run_only',
    automaticDeletionEnabled: false,
    lagosDate: getLagosDate(),
    report: dryRunReport
  })
}
