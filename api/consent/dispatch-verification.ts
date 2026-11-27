import crypto from 'node:crypto'

interface ServerlessRequest {
  method?: string
  headers: Record<string, string | string[] | undefined>
  body?: unknown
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

function maskContact(channel: 'email' | 'phone', raw: string): string {
  const clean = raw.trim()
  if (channel === 'email') {
    const at = clean.indexOf('@')
    if (at > 1) return `${clean[0]}***${clean.slice(at)}`
    return '***'
  }
  const digits = clean.replace(/[^0-9]/g, '')
  return digits.length >= 4 ? `****${digits.slice(-4)}` : '****'
}

export default async function handler(req: ServerlessRequest, res: ServerlessResponse) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' })
  }

  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY

  if (!supabaseUrl || !serviceRoleKey) {
    return res.status(500).json({
      dispatched: false,
      error: 'Server configuration incomplete: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.'
    })
  }

  const authHeader = getHeader(req, 'authorization') || ''
  const jwt = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : ''
  if (!jwt) {
    return res.status(401).json({ dispatched: false, error: 'Authentication bearer token required.' })
  }

  const bodyObj =
    typeof req.body === 'string'
      ? (JSON.parse(req.body || '{}') as Record<string, unknown>)
      : ((req.body as Record<string, unknown>) || {})

  const correctionId = typeof bodyObj.correctionId === 'string' ? bodyObj.correctionId.trim() : ''
  if (!correctionId) {
    return res.status(400).json({ dispatched: false, error: 'correctionId is required.' })
  }

  const serviceHeaders = {
    apikey: serviceRoleKey,
    Authorization: `Bearer ${serviceRoleKey}`,
    'Content-Type': 'application/json'
  }

  // 1. Resolve authenticated caller identity
  const userRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
    headers: { apikey: serviceRoleKey, Authorization: `Bearer ${jwt}` }
  })
  if (!userRes.ok) {
    return res.status(401).json({ dispatched: false, error: 'Invalid or expired caller session.' })
  }
  const userJson = (await userRes.json()) as { id?: string }
  const callerId = userJson.id
  if (!callerId) {
    return res.status(401).json({ dispatched: false, error: 'Unable to resolve caller identity.' })
  }

  // 2. Load correction row & caller admin status via service role
  const corrRes = await fetch(
    `${supabaseUrl}/rest/v1/attendance_corrections?id=eq.${encodeURIComponent(correctionId)}&select=*`,
    { headers: serviceHeaders }
  )
  const corrRows = (corrRes.ok ? await corrRes.json() : []) as Array<Record<string, unknown>>
  const corr = corrRows[0]
  if (!corr) {
    return res.status(404).json({ dispatched: false, error: 'Correction request not found.' })
  }

  const rolesRes = await fetch(
    `${supabaseUrl}/rest/v1/user_roles?user_id=eq.${encodeURIComponent(callerId)}&select=role_name`,
    { headers: serviceHeaders }
  )
  const roleRows = (rolesRes.ok ? await rolesRes.json() : []) as Array<{ role_name?: string }>
  const isAdmin = roleRows.some((r) => r.role_name === 'system_admin')

  if (corr.requested_by !== callerId && !isAdmin) {
    return res.status(403).json({
      dispatched: false,
      error: 'Only the initiating leader or a System Administrator can trigger participant OTP dispatch.'
    })
  }

  if (corr.status !== 'pending_consent') {
    return res.status(400).json({
      dispatched: false,
      error: 'Verification OTP can only be dispatched while the correction is pending_consent.'
    })
  }

  const verificationChannel = corr.verification_channel as 'email' | 'phone' | 'unverified'
  if (verificationChannel === 'unverified') {
    return res.status(422).json({
      dispatched: false,
      channel: 'unverified',
      error: 'No verified participant email or phone number exists in the database for out-of-band verification.'
    })
  }

  // 3. Look up authoritative DB contact from members / session_visitors
  let recipientRaw: string | null = null
  if (corr.target_record_type === 'member_attendance' && typeof corr.attendance_record_id === 'string') {
    const attRes = await fetch(
      `${supabaseUrl}/rest/v1/attendance_records?id=eq.${encodeURIComponent(corr.attendance_record_id)}&select=member_id`,
      { headers: serviceHeaders }
    )
    const attRows = (attRes.ok ? await attRes.json() : []) as Array<{ member_id?: string }>
    const memberId = attRows[0]?.member_id || (corr.target_member_id as string | undefined)
    if (memberId) {
      const memRes = await fetch(
        `${supabaseUrl}/rest/v1/members?id=eq.${encodeURIComponent(memberId)}&select=email,phone_number`,
        { headers: serviceHeaders }
      )
      const memRows = (memRes.ok ? await memRes.json() : []) as Array<{
        email?: string | null
        phone_number?: string | null
      }>
      recipientRaw =
        verificationChannel === 'email' ? memRows[0]?.email || null : memRows[0]?.phone_number || null
    }
  } else if (typeof corr.session_visitor_id === 'string') {
    const visRes = await fetch(
      `${supabaseUrl}/rest/v1/session_visitors?id=eq.${encodeURIComponent(corr.session_visitor_id)}&select=contact_phone`,
      { headers: serviceHeaders }
    )
    const visRows = (visRes.ok ? await visRes.json() : []) as Array<{ contact_phone?: string | null }>
    recipientRaw = visRows[0]?.contact_phone || null

    if (!recipientRaw && typeof corr.target_member_id === 'string') {
      const memRes = await fetch(
        `${supabaseUrl}/rest/v1/members?id=eq.${encodeURIComponent(corr.target_member_id)}&select=email,phone_number`,
        { headers: serviceHeaders }
      )
      const memRows = (memRes.ok ? await memRes.json() : []) as Array<{
        email?: string | null
        phone_number?: string | null
      }>
      recipientRaw =
        verificationChannel === 'email' ? memRows[0]?.email || null : memRows[0]?.phone_number || null
    }
  }

  if (!recipientRaw) {
    return res.status(422).json({
      dispatched: false,
      channel: verificationChannel,
      error: 'Participant verified contact could not be located on file.'
    })
  }

  // 4. Generate 6-digit OTP on server & store ONLY its SHA-256 hash; never return plaintext OTP
  const otpPlain = String(crypto.randomInt(100000, 1000000))
  const otpHash = crypto.createHash('sha256').update(otpPlain).digest('hex')
  const otpExpiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString()
  const masked = maskContact(verificationChannel, recipientRaw)

  let deliveryStatus: 'sent' | 'failed' | 'provider_not_configured' = 'provider_not_configured'
  let providerName = 'none'
  let providerMessageId: string | null = null
  let errorDetail: string | null = null

  if (verificationChannel === 'email' && process.env.RESEND_API_KEY) {
    providerName = 'resend'
    const emailRes = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from: process.env.CONSENT_FROM_EMAIL || 'YSA AMS <no-reply@obantokoyouth.org>',
        to: [recipientRaw],
        subject: 'YSA AMS Attendance Correction Verification Code',
        text: `Your YSA AMS participant verification code is ${otpPlain}. It expires in 15 minutes. Never share this code with anyone asking to approve on your behalf.`
      })
    })
    if (emailRes.ok) {
      const emailData = (await emailRes.json()) as { id?: string }
      deliveryStatus = 'sent'
      providerMessageId = emailData.id || null
    } else {
      deliveryStatus = 'failed'
      errorDetail = `Email provider returned HTTP ${emailRes.status}`
    }
  } else if (verificationChannel === 'phone' && process.env.SMS_WEBHOOK_URL) {
    providerName = 'sms_webhook'
    const smsRes = await fetch(process.env.SMS_WEBHOOK_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(process.env.SMS_WEBHOOK_SECRET
          ? { 'X-Webhook-Secret': process.env.SMS_WEBHOOK_SECRET }
          : {})
      },
      body: JSON.stringify({
        to: recipientRaw,
        message: `YSA AMS verification code: ${otpPlain} (valid 15 mins).`
      })
    })
    if (smsRes.ok) {
      const smsData = (await smsRes.json().catch(() => ({}))) as { id?: string }
      deliveryStatus = 'sent'
      providerMessageId = smsData.id || null
    } else {
      deliveryStatus = 'failed'
      errorDetail = `SMS gateway returned HTTP ${smsRes.status}`
    }
  }

  // Record dispatch attempt in database via service-role-only RPC
  await fetch(`${supabaseUrl}/rest/v1/rpc/rpc_record_channel_otp_dispatch`, {
    method: 'POST',
    headers: serviceHeaders,
    body: JSON.stringify({
      p_correction_id: correctionId,
      p_otp_hash: otpHash,
      p_expires_at: otpExpiresAt,
      p_channel: verificationChannel,
      p_provider: providerName,
      p_provider_message_id: providerMessageId,
      p_delivery_status: deliveryStatus,
      p_error_detail: errorDetail
    })
  })

  if (deliveryStatus !== 'sent') {
    return res.status(deliveryStatus === 'provider_not_configured' ? 503 : 502).json({
      dispatched: false,
      channel: verificationChannel,
      maskedContact: masked,
      expiresAt: null,
      provider: providerName,
      error:
        deliveryStatus === 'provider_not_configured'
          ? `Out-of-band ${verificationChannel} verification provider is not configured on the server. Request remains pending until verified or overridden by a System Administrator.`
          : errorDetail || 'Failed to deliver verification code.'
    })
  }

  return res.status(200).json({
    dispatched: true,
    channel: verificationChannel,
    maskedContact: masked,
    expiresAt: otpExpiresAt,
    provider: providerName
  })
}
