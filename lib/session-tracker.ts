import { SupabaseClient } from '@supabase/supabase-js'
import { FREE_TRIAL_MAX_SESSIONS, hasActiveMembership } from './plans'

/**
 * Increment the free-trial counter. Pass the service-role client: authenticated
 * users cannot update sessions_used or free_trial_expired.
 */
export async function recordTrialSession(supabase: SupabaseClient, userId: string) {
  const { data: landlord, error } = await supabase
    .from('landlords')
    .select('id, plan, sessions_used, free_trial_expired, free_trial_started_at, grandfathered, stripe_subscription_id')
    .eq('auth_user_id', userId)
    .maybeSingle()

  if (error) throw error
  if (!landlord) return null
  if (hasActiveMembership(landlord) || landlord.free_trial_expired || landlord.plan !== 'free') {
    return landlord
  }

  const newCount = (landlord.sessions_used || 0) + 1
  const isExpired = newCount >= FREE_TRIAL_MAX_SESSIONS
  const patch: {
    sessions_used: number
    free_trial_expired: boolean
    free_trial_started_at?: string
  } = {
    sessions_used: newCount,
    free_trial_expired: isExpired,
  }
  if (!landlord.free_trial_started_at) {
    patch.free_trial_started_at = new Date().toISOString()
  }

  const { error: updateError } = await supabase
    .from('landlords')
    .update(patch)
    .eq('id', landlord.id)

  if (updateError) throw updateError
  return { ...landlord, sessions_used: newCount, free_trial_expired: isExpired }
}

export function isTrialActive(landlord: {
  plan: string
  sessions_used: number
  free_trial_expired: boolean
  grandfathered?: boolean | null
  stripe_subscription_id?: string | null
}): boolean {
  if (hasActiveMembership(landlord) || landlord.plan !== 'free') return false
  return !landlord.free_trial_expired && landlord.sessions_used < FREE_TRIAL_MAX_SESSIONS
}
