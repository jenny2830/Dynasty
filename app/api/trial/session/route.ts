import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { recordTrialSession } from '@/lib/session-tracker'

export const dynamic = 'force-dynamic'

/** Count one local-calendar-day visit against the free trial. Service role only. */
export async function POST() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const result = await recordTrialSession(createAdminClient(), user.id)
    if (!result) {
      return NextResponse.json({ error: 'Landlord profile not found' }, { status: 404 })
    }
    return NextResponse.json({
      sessionsUsed: result.sessions_used,
      freeTrialExpired: result.free_trial_expired,
    })
  } catch (error) {
    console.error('trial session error:', error)
    return NextResponse.json({ error: 'Could not update trial session' }, { status: 500 })
  }
}
