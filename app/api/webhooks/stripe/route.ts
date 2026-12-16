import { NextResponse } from 'next/server'
import Stripe from 'stripe'
import { createAdminClient } from '@/lib/supabase/admin'
import { getStripeClient } from '@/lib/stripe/client'

export const dynamic = 'force-dynamic'

// Legacy price IDs — subscriptions on these prices are still valid memberships.
// We never gate access by which price was used; any active subscription = full access.
const LEGACY_PRICE_IDS = new Set(
  [
    process.env.STRIPE_PRICE_STARTER,
    process.env.STRIPE_PRICE_LANDLORD,
    process.env.STRIPE_PRICE_PORTFOLIO,
  ].filter(Boolean),
)
void LEGACY_PRICE_IDS // referenced only for documentation; not used in logic below

export async function POST(request: Request) {
  const stripe = getStripeClient()
  const body = await request.text()
  const signature = request.headers.get('stripe-signature')!

  let event: Stripe.Event

  try {
    event = stripe.webhooks.constructEvent(
      body,
      signature,
      process.env.STRIPE_WEBHOOK_SECRET!,
    )
  } catch (err) {
    console.error('Webhook signature verification failed:', err)
    return NextResponse.json({ error: 'Invalid signature' }, { status: 400 })
  }

  const supabase = createAdminClient()

  switch (event.type) {
    case 'checkout.session.completed': {
      const session = event.data.object as Stripe.Checkout.Session
      const landlordId = session.metadata?.landlord_id
      const subscriptionId = session.subscription as string

      if (landlordId) {
        const billing = session.metadata?.billing
        const billingInterval =
          billing === 'yearly' ? 'year' : billing === 'monthly' ? 'month' : null
        // plan = 'landlord' is the paid value. Access also follows the subscription id.
        // grandfathered is left untouched so pre-existing accounts keep access if they cancel later.
        await supabase
          .from('landlords')
          .update({
            plan: 'landlord',
            stripe_subscription_id: subscriptionId,
            stripe_customer_id: session.customer as string,
            ...(billingInterval ? { billing_interval: billingInterval } : {}),
          })
          .eq('id', landlordId)
      }
      break
    }

    case 'customer.subscription.updated': {
      const subscription = event.data.object as Stripe.Subscription
      const customerId = subscription.customer as string
      const isActive =
        subscription.status === 'active' || subscription.status === 'trialing'

      if (isActive) {
        const interval = subscription.items?.data?.[0]?.price?.recurring?.interval
        const billingInterval = interval === 'year' || interval === 'month' ? interval : null
        await supabase
          .from('landlords')
          .update({
            stripe_subscription_id: subscription.id,
            ...(billingInterval ? { billing_interval: billingInterval } : {}),
          })
          .eq('stripe_customer_id', customerId)
      } else {
        // Past-due / canceled / unpaid / paused → revoke the paid membership.
        // grandfathered stays set, so accounts that pre-date the free plan keep access.
        await supabase
          .from('landlords')
          .update({ plan: 'free', stripe_subscription_id: null, billing_interval: null })
          .eq('stripe_customer_id', customerId)
      }
      break
    }

    case 'customer.subscription.deleted': {
      const subscription = event.data.object as Stripe.Subscription
      const customerId = subscription.customer as string

      await supabase
        .from('landlords')
        .update({ plan: 'free', stripe_subscription_id: null, billing_interval: null })
        .eq('stripe_customer_id', customerId)
      break
    }

    case 'invoice.payment_failed': {
      const invoice = event.data.object as Stripe.Invoice
      const customerId = invoice.customer as string
      console.error(`Payment failed for customer: ${customerId}`)
      break
    }
  }

  return NextResponse.json({ received: true })
}
