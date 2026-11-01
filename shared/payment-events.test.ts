import { describe, expect, test } from "vitest";
import { canTransition } from "../apps/website/src/server/postgres/payments/events";
import { normalizeSnapEvent, snap } from "../apps/website/src/server/postgres/payments/providers/snap";

const envelope = (type: string, object: object) => ({
  id: "evt_1",
  type,
  created_at: 123,
  data: { object },
});

describe("SNAP normalizeEvent", () => {
  const subscription = {
    id: "sub_1",
    customer_id: "cus_1",
    price_id: "price_1",
    status: "active",
    current_period_end: 1000,
    cancel_at_period_end: true,
    trial_end: 500,
    latest_invoice_id: "in_1",
    metadata: { userId: "u1", planKey: "pro" },
  };
  const expectedSubscription = {
    kind: "subscription.updated",
    occurredAt: 123,
    providerSubscriptionId: "sub_1",
    customerId: "cus_1",
    priceId: "price_1",
    status: "active",
    interval: undefined,
    currentPeriodEnd: 1000,
    cancelAtPeriodEnd: true,
    trialEndsAt: 500,
    latestInvoiceId: "in_1",
    metadata: { userId: "u1", planKey: "pro" },
  };

  test.each([
    "subscription.created",
    "subscription.updated",
    "subscription.trial_will_end",
  ])("%s → subscription.updated", (type) => {
    expect(normalizeSnapEvent(envelope(type, subscription))).toEqual(
      expectedSubscription,
    );
  });

  test("camelCase payload normalizes the same as snake_case", () => {
    const camel = {
      id: "sub_1",
      customerId: "cus_1",
      priceId: "price_1",
      status: "active",
      currentPeriodEnd: 1000,
      cancelAtPeriodEnd: true,
      trialEnd: 500,
      latestInvoiceId: "in_1",
      metadata: { userId: "u1", planKey: "pro" },
    };
    expect(
      normalizeSnapEvent({
        type: "subscription.updated",
        createdAt: 123,
        data: { object: camel },
      }),
    ).toEqual(expectedSubscription);
  });

  test("an unmodelled status becomes undefined", () => {
    const event = normalizeSnapEvent(
      envelope("subscription.updated", { id: "sub_1", status: "paused" }),
    );
    expect(event).toMatchObject({ kind: "subscription.updated" });
    expect(event.kind === "subscription.updated" && event.status).toBe(
      undefined,
    );
  });

  test("subscription.deleted", () => {
    expect(
      normalizeSnapEvent(envelope("subscription.deleted", { id: "sub_1" })),
    ).toEqual({
      kind: "subscription.deleted",
      occurredAt: 123,
      providerSubscriptionId: "sub_1",
      metadata: {},
    });
  });

  test.each(["invoice.paid", "invoice.payment_failed"])("%s", (type) => {
    expect(
      normalizeSnapEvent(
        envelope(type, {
          id: "in_1",
          subscription_id: "sub_1",
          amount_due: 1200,
          currency: "usd",
          hosted_invoice_url: "https://pay.test/in_1",
          paid_at: 7,
          due_at: 8,
        }),
      ),
    ).toEqual({
      kind: type,
      occurredAt: 123,
      invoiceId: "in_1",
      providerSubscriptionId: "sub_1",
      amountCents: 1200,
      currency: "usd",
      hostedInvoiceUrl: "https://pay.test/in_1",
      paidAt: 7,
      dueAt: 8,
      metadata: {},
    });
  });

  test("camelCase invoice fields", () => {
    expect(
      normalizeSnapEvent(
        envelope("invoice.paid", {
          id: "in_1",
          subscriptionId: "sub_1",
          amountDue: 1200,
          hostedInvoiceUrl: "https://pay.test/in_1",
        }),
      ),
    ).toMatchObject({
      providerSubscriptionId: "sub_1",
      amountCents: 1200,
      hostedInvoiceUrl: "https://pay.test/in_1",
    });
  });

  test.each(["payment.succeeded", "payment.failed"])("%s", (type) => {
    const metadata = { kind: "credit_pack", orderId: "o1" };
    expect(
      normalizeSnapEvent(
        envelope(type, { id: "pay_1", amount: 500, currency: "USD", metadata }),
      ),
    ).toEqual({
      kind: type,
      occurredAt: 123,
      paymentId: "pay_1",
      amountCents: 500,
      currency: "USD",
      metadata,
    });
  });

  test("checkout.session.completed → payment.succeeded naming the payment", () => {
    for (const idKey of ["transaction_id", "transactionId"]) {
      expect(
        normalizeSnapEvent(
          envelope("checkout.session.completed", {
            id: "cs_1",
            [idKey]: "pay_1",
            amount: 500,
          }),
        ),
      ).toMatchObject({
        kind: "payment.succeeded",
        paymentId: "pay_1",
        checkoutId: "cs_1",
        amountCents: 500,
      });
    }
  });

  test("unknown type", () => {
    expect(normalizeSnapEvent(envelope("customer.created", {}))).toEqual({
      kind: "unknown",
      occurredAt: 123,
      type: "customer.created",
    });
  });

  test("snap.normalizeEvent parses the stored raw body", () => {
    expect(
      snap.normalizeEvent(
        JSON.stringify(envelope("subscription.deleted", { id: "sub_9" })),
      ),
    ).toMatchObject({ kind: "subscription.deleted", providerSubscriptionId: "sub_9" });
  });
});

describe("subscription status transitions", () => {
  test("allowed", () => {
    expect(canTransition("incomplete", "active")).toBe(true);
    expect(canTransition("incomplete", "incomplete_expired")).toBe(true);
    expect(canTransition("active", "past_due")).toBe(true);
    expect(canTransition("past_due", "active")).toBe(true);
    expect(canTransition("trialing", "active")).toBe(true);
    expect(canTransition("active", "active")).toBe(true);
    expect(canTransition("active", "trialing")).toBe(true);
    expect(canTransition("incomplete_expired", "canceled")).toBe(true);
  });

  test("forbidden", () => {
    expect(canTransition("canceled", "active")).toBe(false);
    expect(canTransition("incomplete_expired", "active")).toBe(false);
    expect(canTransition("active", "incomplete")).toBe(false);
    expect(canTransition("past_due", "trialing")).toBe(false);
  });
});

describe("SNAP hosted invoice links", () => {
  test("relative links resolve against SNAP_HOSTED_BASE_URL; absolute pass through", () => {
    process.env.SNAP_HOSTED_BASE_URL = "https://snap.example";
    try {
      const rel = normalizeSnapEvent(
        envelope("invoice.paid", {
          id: "in_1",
          amount_due: 1200,
          hosted_invoice_url: "/invoice/tok_1",
        }),
      );
      expect(rel).toMatchObject({
        hostedInvoiceUrl: "https://snap.example/invoice/tok_1",
      });
      const abs = normalizeSnapEvent(
        envelope("invoice.paid", {
          id: "in_2",
          amount_due: 1200,
          hosted_invoice_url: "https://pay.test/in_2",
        }),
      );
      expect(abs).toMatchObject({ hostedInvoiceUrl: "https://pay.test/in_2" });
    } finally {
      delete process.env.SNAP_HOSTED_BASE_URL;
    }
  });
});

describe("SNAP live payload shape (fields on data, not data.object)", () => {
  const live = (type: string, data: object) => ({
    id: "evt_live",
    type,
    created: 1791464889978,
    data,
  });

  test("subscription.updated reads flat data and trial_ends_at", () => {
    expect(
      normalizeSnapEvent(
        live("subscription.updated", {
          object: "subscription",
          id: "sub_live",
          customer_id: "cus_live",
          price_id: "price_live",
          status: "active",
          current_period_end: 2000,
          cancel_at_period_end: false,
          trial_ends_at: 1500,
          latest_invoice_id: "in_live",
          metadata: { userId: "u1", planKey: "pro", interval: "month" },
        }),
      ),
    ).toMatchObject({
      kind: "subscription.updated",
      occurredAt: 1791464889978,
      providerSubscriptionId: "sub_live",
      status: "active",
      trialEndsAt: 1500,
      metadata: { planKey: "pro" },
    });
  });

  test("invoice.paid takes subscription id from metadata, total, and the slug", () => {
    process.env.SNAP_HOSTED_BASE_URL = "https://snap.example";
    try {
      expect(
        normalizeSnapEvent(
          live("invoice.paid", {
            object: "invoice",
            id: "in_live",
            total: 1200,
            currency: "USD",
            hosted_invoice_slug: "tok_live",
            paid_at: 1791464890000,
            metadata: { subscription_id: "sub_live" },
          }),
        ),
      ).toMatchObject({
        kind: "invoice.paid",
        invoiceId: "in_live",
        providerSubscriptionId: "sub_live",
        amountCents: 1200,
        hostedInvoiceUrl: "https://snap.example/invoice/tok_live",
      });
    } finally {
      delete process.env.SNAP_HOSTED_BASE_URL;
    }
  });

  test("payment.succeeded reads flat data", () => {
    expect(
      normalizeSnapEvent(
        live("payment.succeeded", {
          object: "payment",
          id: "pay_live",
          amount: 200,
          currency: "USD",
          metadata: { kind: "credit_pack", orderId: "o1" },
        }),
      ),
    ).toMatchObject({
      kind: "payment.succeeded",
      paymentId: "pay_live",
      amountCents: 200,
      metadata: { kind: "credit_pack" },
    });
  });
});
