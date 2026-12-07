import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { billingStatus, paidCoverage, providerDate } from '../src/lib/billing-state.ts';
import { utcUploadDay } from '../src/lib/pdf-upload.ts';
import { verifyRazorpaySignature } from '../src/lib/razorpay-signatures.ts';

const now = new Date('2026-12-07T16:00:00Z');
const paidThrough = new Date('2027-01-07T16:00:00Z');
const unpaid = { paidCount: null, paidThrough: null };
const subscription = {
    razorpaySubscriptionId: 'sub_example',
    subscriptionStatus: 'created',
    checkoutVerifiedAt: null,
    paidThrough: null,
    chargeAt: null,
    cancelAtCycleEnd: false,
};

test('an open checkout or an authenticated mandate leaves the account on Free', () => {
    assert.equal(billingStatus(null, now).state, 'free');
    assert.equal(billingStatus(subscription, now).state, 'awaiting_payment');
    const verified = billingStatus({ ...subscription, checkoutVerifiedAt: now }, now);
    assert.equal(verified.state, 'verifying');
    assert.equal(verified.canCheckout, false);
    assert.equal(verified.hasPro, false);
    for (const status of ['authenticated', 'active']) {
        assert.deepEqual(paidCoverage(unpaid, { status, paidCount: 0, currentEnd: paidThrough }), unpaid);
    }
});

test('a paid billing cycle enables Pro immediately and ends at the paid-through boundary', () => {
    const coverage = paidCoverage(unpaid, { status: 'active', paidCount: 1, currentEnd: paidThrough });
    const active = { ...subscription, ...coverage, subscriptionStatus: 'active' };
    assert.equal(billingStatus(active, now).state, 'pro');
    assert.equal(billingStatus(active, now).hasPro, true);
    assert.equal(billingStatus(active, now).canCheckout, false);
    assert.equal(billingStatus(active, paidThrough).hasPro, false);
});

test('failed renewal and repeated snapshots cannot extend paid coverage', () => {
    const paid = { paidCount: 1, paidThrough };
    const nextEnd = new Date('2027-02-07T16:00:00Z');
    assert.deepEqual(paidCoverage(paid, { status: 'pending', paidCount: 1, currentEnd: nextEnd }), paid);
    assert.deepEqual(paidCoverage(paid, { status: 'active', paidCount: 1, currentEnd: nextEnd }), paid);
    assert.deepEqual(
        paidCoverage(paid, { status: 'active', paidCount: 2, currentEnd: nextEnd }),
        { paidCount: 2, paidThrough: nextEnd },
    );
    const failed = { ...subscription, ...paid, subscriptionStatus: 'pending' };
    assert.equal(billingStatus(failed, now).state, 'payment_failed');
    assert.equal(billingStatus(failed, now).hasPro, true);
    assert.equal(billingStatus(failed, paidThrough).hasPro, false);
});

test('cancellation preserves already-paid access without scheduling another charge', () => {
    const cancelled = { ...subscription, subscriptionStatus: 'cancelled', paidThrough, chargeAt: paidThrough };
    assert.equal(billingStatus(cancelled, now).hasPro, true);
    assert.equal(billingStatus(cancelled, now).nextCharge, null);
    assert.equal(billingStatus(cancelled, paidThrough).state, 'ended');
    assert.equal(billingStatus(cancelled, paidThrough).canCheckout, true);
});

test('nullable Razorpay timestamps are preserved and PDF days reset at midnight UTC', () => {
    assert.equal(providerDate(null), null);
    assert.equal(providerDate(undefined), null);
    assert.equal(providerDate(0), null);
    assert.equal(providerDate(1796688000).toISOString(), '2026-12-08T00:00:00.000Z');
    assert.equal(utcUploadDay(new Date('2026-12-07T23:59:59.999Z')), '2026-12-07');
    assert.equal(utcUploadDay(new Date('2026-12-08T00:00:00Z')), '2026-12-08');
});

test('Razorpay signatures bind the payment to its locally stored subscription and the raw webhook body', () => {
    const sign = (payload, secret) => createHmac('sha256', secret).update(payload).digest('hex');
    const checkout = 'pay_example|sub_example';
    const signature = sign(checkout, 'checkout-fixture-key');
    assert.equal(verifyRazorpaySignature(checkout, signature, 'checkout-fixture-key'), true);
    assert.equal(verifyRazorpaySignature('pay_example|sub_different', signature, 'checkout-fixture-key'), false);
    const raw = '{ "event": "subscription.charged" }';
    const webhookSignature = sign(raw, 'webhook-fixture-key');
    assert.equal(verifyRazorpaySignature(raw, webhookSignature, 'webhook-fixture-key'), true);
    assert.equal(verifyRazorpaySignature(JSON.stringify(JSON.parse(raw)), webhookSignature, 'webhook-fixture-key'), false);
    assert.equal(verifyRazorpaySignature(raw, 'invalid', 'webhook-fixture-key'), false);
});
