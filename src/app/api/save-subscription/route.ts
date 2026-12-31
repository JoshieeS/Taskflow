import { NextRequest } from 'next/server'
import { createServerSupabaseClient } from '@/lib/supabase-server'

type PushSubscriptionPayload = {
  endpoint: string
  keys: {
    p256dh: string
    auth: string
  }
}

function isPushSubscription(
  value: unknown
): value is PushSubscriptionPayload {
  if (typeof value !== 'object' || value === null){
    return false
  }

  const sub = value as Record<string, unknown>

  if (typeof sub.endpoint !== 'string') {
    return false
  }

  if (!sub.endpoint.startsWith('https://')) {
    return false
  }

  if (typeof sub.keys !== 'object' || sub.keys === null) {
    return false
  }

  const keys = sub.keys as Record<string, unknown>
  return (
    typeof keys.p256dh === 'string' &&
    keys.p256dh.length > 0 &&
    typeof keys.auth === 'string' &&
    keys.auth.length > 0
  )
}

export async function POST(req: NextRequest) {
  let sub: unknown

  try{
    const body = await req.json()
    sub = body?.sub
  } catch {
    return Response.json(
      {
        ok: false,
        reason: 'Invalid JSON body'
      },
      {status: 400}
    )
  }

  const supabase = await createServerSupabaseClient()

  const {
    data: {user},
    error: authError,
  } = await supabase.auth.getUser()

  if (authError || !user) {
    return Response.json(
      {
        ok: false,
        reason: 'Unauthorized',
      },
      { status: 401 }
    )
  }

  if (!isPushSubscription(sub)) {
    return Response.json(
      {
        ok: false,
        reason: 'Invalid Subscription Payload',
      },
      {status: 400}
    )
  }

  console.log('[save-subscription] Valid Authentication Subscription Received')

  const { error } = await supabase
    .from('push_subscriptions')
    .upsert({
      user_id:  user.id,
      endpoint: sub.endpoint,
      p256dh:   sub.keys.p256dh,
      auth_key: sub.keys.auth,
    }, { onConflict: 'endpoint' })

  if (error) {
    console.error('[save-subscription] DB error:', error)
    return Response.json({ ok: false, reason: error.message }, { status: 500 })
  }

  console.log('[save-subscription] saved')
  return Response.json({ ok: true })
}

export async function DELETE(req: NextRequest) {

  const supabase = await createServerSupabaseClient()

  const {
    data: {user},
    error: authError,
  } = await supabase.auth.getUser()

  if (authError || !user) {
    return Response.json(
      {
        ok: false,
        reason: 'Unauthorized',
      },
      { status: 401 }
    )
  }
  let endpoint: unknown

  try {
    const body = await req.json()
    endpoint = body?.endpoint
  } catch {
    return Response.json(
      {
        ok: false,
        reason: 'Invalid JSON body'
      },
      { status: 400}
    )
  }

  if (
    typeof endpoint != 'string' ||
    !endpoint.startsWith('https://')
  ){
    return Response.json(
      {
        ok: false,
        reason: 'Invalid Subscription Endpoint',
      },
      {status: 400}
    )
  }

  const { error } = await supabase
  .from('push_subscriptions')
  .delete()
  .eq('user_id', user.id)
  .eq('endpoint', endpoint)

  if (error) {
    console.error('[delete-subscription] Database error')

    return Response.json(
      {
        ok: false,
        reason: 'Failed to delete subscription'
      },
      {status: 500}
    )
  }
  return Response.json({ok: true})

}