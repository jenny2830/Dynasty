'use client'

import { useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { TrialBanner } from '@/components/TrialBanner'
import { localDateISO } from '@/lib/utils'

interface DashboardClientWrapperProps {
  landlordId: string
  isMember: boolean
  sessionsUsed: number
  trialExpired: boolean
  children: React.ReactNode
}

export function DashboardClientWrapper({
  landlordId,
  isMember,
  sessionsUsed,
  trialExpired,
  children,
}: DashboardClientWrapperProps) {
  const router = useRouter()
  const tracked = useRef(false)

  useEffect(() => {
    if (tracked.current || !landlordId) return
    // Members and users whose trial has already expired don't consume trial sessions
    if (isMember || trialExpired) return

    const sessionKey = `dynasty_session_${localDateISO()}`

    if (sessionStorage.getItem(sessionKey)) return
    sessionStorage.setItem(sessionKey, 'counted')
    tracked.current = true

    // The counter columns are not writable by the signed-in user. The route
    // increments them with the service role and ignores any client-supplied count.
    fetch('/api/trial/session', { method: 'POST' })
      .then(async (res) => {
        if (!res.ok) return
        const json = (await res.json().catch(() => null)) as { freeTrialExpired?: boolean } | null
        if (json?.freeTrialExpired) router.refresh()
      })
      .catch(() => {
        // Best-effort. A failed count must not break the dashboard.
      })
  }, [landlordId, isMember, trialExpired, router])

  return (
    <>
      <TrialBanner isMember={isMember} sessionsUsed={sessionsUsed} trialExpired={trialExpired} />
      {children}
    </>
  )
}
