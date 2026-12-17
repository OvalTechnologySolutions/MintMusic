import Stripe from 'stripe';
import { config, isStripeConfigured } from '../config.js';
import { env, isDatabaseConfigured } from '../config/env.js';
import { getPrisma } from '../lib/prisma.js';
import { micros } from '../lib/money.js';
import { fund, serializable } from './ledger.js';
import { findUserById, setStripeConnect } from '../store/users.js';

let stripe: Stripe | null = null;

function getStripe(): Stripe {
  if (!isStripeConfigured()) {
    throw new Error('Stripe is not configured. Set STRIPE_SECRET_KEY.');
  }
  if (!stripe) {
    stripe = new Stripe(config.stripeSecretKey);
  }
  return stripe;
}

export async function ensureConnectAccount(userId: string): Promise<string> {
  const user = await findUserById(userId);
  if (!user) throw new Error('User not found');
  if (user.creatorStatus !== 'approved') {
    throw new Error('Creator account not approved');
  }

  if (user.stripeConnectAccountId) {
    return user.stripeConnectAccountId;
  }

  const client = getStripe();
  const account = await client.accounts.create({
    type: 'express',
    email: user.email,
    metadata: { mintmusicUserId: userId },
    capabilities: {
      card_payments: { requested: true },
      transfers: { requested: true },
    },
    business_type: 'individual',
  });

  await setStripeConnect(userId, account.id, false, false);
  return account.id;
}

export async function createConnectOnboardingLink(
  userId: string
): Promise<string> {
  const accountId = await ensureConnectAccount(userId);
  const client = getStripe();
  const link = await client.accountLinks.create({
    account: accountId,
    refresh_url: `${config.webUrl}${config.stripeConnectReturnPath}&refresh=1`,
    return_url: `${config.webUrl}${config.stripeConnectReturnPath}&connected=1`,
    type: 'account_onboarding',
  });
  return link.url;
}

export async function refreshConnectStatus(userId: string) {
  const user = await findUserById(userId);
  if (!user?.stripeConnectAccountId) {
    return {
      connected: false,
      chargesEnabled: false,
      payoutsEnabled: false,
      onboardingComplete: false,
    };
  }

  const client = getStripe();
  const account = await client.accounts.retrieve(user.stripeConnectAccountId);
  const chargesEnabled = account.charges_enabled ?? false;
  const payoutsEnabled = account.payouts_enabled ?? false;

  await setStripeConnect(
    userId,
    user.stripeConnectAccountId,
    chargesEnabled,
    payoutsEnabled
  );

  return {
    connected: true,
    chargesEnabled,
    payoutsEnabled,
    onboardingComplete: chargesEnabled && payoutsEnabled,
  };
}

export async function createDonationCheckout(
  creatorUserId: string,
  amountCents: number,
  successUrl: string,
  cancelUrl: string
): Promise<{ url: string; sessionId: string }> {
  if (amountCents < 100) throw new Error('Minimum donation is $1.00');

  const creator = await findUserById(creatorUserId);
  if (!creator?.stripeConnectAccountId) {
    throw new Error('Creator has not connected Stripe for payouts');
  }

  const status = await refreshConnectStatus(creatorUserId);
  if (!status.chargesEnabled) {
    throw new Error('Creator cannot accept payments yet');
  }

  const client = getStripe();
  const session = await client.checkout.sessions.create({
    mode: 'payment',
    success_url: successUrl,
    cancel_url: cancelUrl,
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: 'usd',
          unit_amount: amountCents,
          product_data: {
            name: `Support ${creator.name}`,
            description: 'Donation to artist on MintMusic',
          },
        },
      },
    ],
    payment_intent_data: {
      transfer_data: {
        destination: creator.stripeConnectAccountId,
      },
    },
    metadata: {
      type: 'donation',
      creatorUserId,
    },
  });

  if (!session.url) throw new Error('Failed to create checkout session');
  return { url: session.url, sessionId: session.id };
}

export async function createReleaseCheckout(
  collectorUserId: string,
  releaseId: string,
  successUrl: string,
  cancelUrl: string
): Promise<{ url: string; sessionId: string }> {
  if (!isDatabaseConfigured()) {
    throw new Error('Database not configured');
  }

  const { getPrisma } = await import('../lib/prisma.js');
  const db = await getPrisma();

  const release = await db.release.findFirst({
    where: { id: releaseId, published: true, offerType: 'standard', tracks: { none: {} } },
    include: { creator: true },
  });
  if (!release) throw new Error('Release not found');

  if (release.creatorId === collectorUserId) {
    throw new Error('Creators cannot purchase their own releases');
  }

  const existing = await db.purchase.findUnique({
    where: {
      collectorId_releaseId_songKey: {
        songKey: '',
        collectorId: collectorUserId,
        releaseId,
      },
    },
  });
  if (existing) throw new Error('You already own this release');

  const creator = await findUserById(release.creatorId);
  if (!creator?.stripeConnectAccountId) {
    throw new Error('Creator has not connected Stripe for payouts');
  }

  const status = await refreshConnectStatus(release.creatorId);
  if (!status.chargesEnabled) {
    throw new Error('Creator cannot accept payments yet');
  }

  if (release.priceCents < 50) {
    throw new Error('Release price is too low for checkout');
  }

  const client = getStripe();
  const session = await client.checkout.sessions.create({
    mode: 'payment',
    success_url: successUrl,
    cancel_url: cancelUrl,
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: release.currency,
          unit_amount: release.priceCents,
          product_data: {
            name: release.title,
            description: `${release.type} by ${release.creator.name}`,
            ...(release.coverUrl ? { images: [release.coverUrl] } : {}),
          },
        },
      },
    ],
    payment_intent_data: {
      transfer_data: {
        destination: creator.stripeConnectAccountId,
      },
      metadata: {
        type: 'release_purchase',
        releaseId,
        collectorUserId,
        creatorUserId: release.creatorId,
      },
    },
    metadata: {
      type: 'release_purchase',
      releaseId,
      collectorUserId,
      creatorUserId: release.creatorId,
    },
  });

  if (!session.url) throw new Error('Failed to create checkout session');
  return { url: session.url, sessionId: session.id };
}

async function recordReleasePurchase(session: Stripe.Checkout.Session): Promise<void> {
  if (session.metadata?.type !== 'release_purchase') return;
  const releaseId = session.metadata.releaseId;
  const collectorUserId = session.metadata.collectorUserId;
  if (!releaseId || !collectorUserId) return;

  if (!isDatabaseConfigured()) return;

  const { getPrisma } = await import('../lib/prisma.js');
  const db = await getPrisma();

  const release = await db.release.findUnique({ where: { id: releaseId } });
  if (!release || release.offerType !== 'standard') return;

  const paymentIntentId =
    typeof session.payment_intent === 'string'
      ? session.payment_intent
      : session.payment_intent?.id;

  await db.purchase.upsert({
    where: {
      collectorId_releaseId_songKey: {
        songKey: '',
        collectorId: collectorUserId,
        releaseId,
      },
    },
    create: {
      collectorId: collectorUserId,
      releaseId,
      stripePaymentId: paymentIntentId ?? session.id,
      amountCents: session.amount_total ?? release.priceCents,
    },
    update: {
      stripePaymentId: paymentIntentId ?? session.id,
    },
  });
}

export async function createWalletCheckout(id: string, userId: string) {
  if (!env.ALPHA_LIVE_PAYMENTS_ENABLED || env.ALPHA_SANDBOX_MODE) throw new Error('Live funding disabled');
  const db = await getPrisma();
  const funding = await db.walletFunding.findFirstOrThrow({ where: { id, userId } });
  const client = getStripe();
  const session = funding.checkoutId ? await client.checkout.sessions.retrieve(funding.checkoutId) : await client.checkout.sessions.create({
    mode: 'payment', payment_method_types: ['card'], metadata: { type: 'wallet_funding', fundingId: id },
    success_url: `${config.webUrl}/collector?funding=complete`, cancel_url: `${config.webUrl}/collector?funding=cancelled`,
    line_items: [{ quantity: 1, price_data: { currency: 'usd', unit_amount: funding.amountCents, product_data: { name: 'MintMusic Wallet' } } }],
  }, { idempotencyKey: `wallet_${id}` });
  if (!funding.checkoutId) await db.walletFunding.update({ where: { id }, data: { checkoutId: session.id } });
  return { sessionId: session.id, checkoutUrl: session.url };
}

async function creditFunding(session: Stripe.Checkout.Session, event: Stripe.Event) {
  const id = session.metadata?.fundingId;
  const paymentId = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id;
  if (!id || !paymentId || !env.ALPHA_LIVE_PAYMENTS_ENABLED || env.ALPHA_SANDBOX_MODE || session.currency !== 'usd' ||
    session.mode !== 'payment' || session.livemode !== event.livemode || event.livemode !== config.stripeSecretKey.includes('_live_')) throw new Error('Invalid wallet funding');
  await serializable(async tx => {
    await tx.$queryRaw`SELECT id FROM wallet_fundings WHERE id = ${id} FOR UPDATE`;
    const funding = await tx.walletFunding.findUniqueOrThrow({ where: { id } });
    if (funding.checkoutId !== session.id || funding.amountCents !== session.amount_total) throw new Error('Funding mismatch');
    if (session.livemode === false && env.NODE_ENV === 'production') throw new Error('Test payments cannot fund production wallets');
    if (funding.transactionId && funding.paymentId === paymentId) return;
    if (funding.transactionId) throw new Error('Payment mismatch');
    const { transactionId } = await fund(tx, funding.userId, `stripe:${id}`, micros(funding.amountCents), paymentId);
    await tx.walletFunding.update({ where: { id }, data: { paymentId, eventId: event.id, transactionId } });
  });
}

export async function handleStripeWebhook(
  rawBody: Buffer,
  signature: string
): Promise<void> {
  const client = getStripe();
  const event = client.webhooks.constructEvent(
    rawBody,
    signature,
    config.stripeWebhookSecret
  );

  if (event.type === 'account.updated') {
    const account = event.data.object as Stripe.Account;
    const userId = account.metadata?.mintmusicUserId;
    if (userId) {
      await setStripeConnect(
        userId,
        account.id,
        account.charges_enabled ?? false,
        account.payouts_enabled ?? false
      );
    }
    return;
  }

  if (event.type === 'checkout.session.completed') {
    const session = event.data.object as Stripe.Checkout.Session;
    if (session.payment_status === 'paid') {
      if (session.metadata?.type === 'wallet_funding') await creditFunding(session, event);
      else await recordReleasePurchase(session);
    }
  }
}
