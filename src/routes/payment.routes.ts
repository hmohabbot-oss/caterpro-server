import { Router, Request, Response } from "express";
import { ObjectId } from "mongodb";
import crypto from "crypto";
import Stripe from "stripe";
import { env } from "../config/env.js";
import { getDB } from "../config/db.js";
import { verifyAuth, requireRole } from "../middlewares/auth.middleware.js";

const router = Router();
let stripeClient: Stripe | null = null;

function getStripeClient(): Stripe | null {
  if (!/^(sk|rk)_test_/.test(env.stripeSecretKey)) return null;
  if (!stripeClient) stripeClient = new Stripe(env.stripeSecretKey);
  return stripeClient;
}

function stripeAmountFromBDT(amount: number): number | null {
  if (!Number.isFinite(amount) || amount <= 0) return null;
  // Stripe treats BDT as a two-decimal currency; API amounts are in paisa.
  const amountInPaisa = Math.round((amount + Number.EPSILON) * 100);
  if (!Number.isSafeInteger(amountInPaisa) || amountInPaisa > 99_999_999) {
    return null;
  }
  return amountInPaisa;
}

async function findReusableStripeSession(
  db: ReturnType<typeof getDB>,
  stripe: Stripe,
  bookingId: ObjectId
): Promise<{ checkoutUrl: string } | { processing: true } | null> {
  const payment = await db.collection("payments").findOne({
    bookingId,
    paymentProvider: "stripe",
    status: "pending",
    stripeCheckoutSessionId: { $type: "string" },
  });

  if (!payment?.stripeCheckoutSessionId) return null;

  const session = await stripe.checkout.sessions.retrieve(
    String(payment.stripeCheckoutSessionId)
  );
  if (session.status === "open" && session.url && session.expires_at * 1000 > Date.now()) {
    return { checkoutUrl: session.url };
  }
  if (session.status === "complete") return { processing: true };

  await db.collection("payments").updateOne(
    { _id: payment._id, status: "pending" },
    {
      $set: {
        status: "failed",
        stripeSessionStatus: "expired",
        updatedAt: new Date(),
      },
    }
  );
  return null;
}

async function handleStripeCheckoutEvent(
  event: Stripe.Event,
  session: Stripe.Checkout.Session,
  successful: boolean
): Promise<void> {
  const db = getDB();
  const paymentAttemptId = session.metadata?.paymentAttemptId;
  const paymentFilter = {
    paymentProvider: "stripe",
    $or: [
      { stripeCheckoutSessionId: session.id },
      ...(paymentAttemptId ? [{ stripePaymentAttemptId: paymentAttemptId }] : []),
    ],
  };
  const payment = await db.collection("payments").findOne(paymentFilter);
  if (!payment) {
    // Let Stripe retry if the event arrives before the session record is persisted.
    throw new Error("Stripe payment record is not available yet.");
  }

  const bookingId = payment.bookingId as ObjectId;
  if (
    !bookingId ||
    !ObjectId.isValid(String(bookingId)) ||
    session.metadata?.bookingId !== String(bookingId) ||
    session.metadata?.customerId !== String(payment.customerId) ||
    (payment.stripeCheckoutSessionId && payment.stripeCheckoutSessionId !== session.id) ||
    session.currency !== "bdt" ||
    (session.amount_total !== null &&
      session.amount_total !== stripeAmountFromBDT(Number(payment.amount)))
  ) {
    throw new Error("Stripe Checkout event does not match its payment record.");
  }

  const booking = await db.collection("bookings").findOne({ _id: bookingId });
  if (!booking || booking.customerId !== payment.customerId) {
    throw new Error("Stripe Checkout event booking could not be verified.");
  }

  const now = new Date();
  const paymentCollection = db.collection("payments");
  const bookingCollection = db.collection("bookings");
  const paymentMatch = { _id: payment._id, status: { $ne: "paid" } };
  const intentId =
    typeof session.payment_intent === "string"
      ? session.payment_intent
      : session.payment_intent?.id;

  if (successful) {
    if (session.payment_status !== "paid" || session.amount_total === null) return;

    await bookingCollection.updateOne(
      { _id: bookingId, paymentStatus: { $ne: "paid" } },
      {
        $set: {
          paymentStatus: "paid",
          transactionId: session.id,
          paidAt: now,
          updatedAt: now,
        },
        $unset: {
          stripeCheckoutLockId: "",
          stripeCheckoutLockExpiresAt: "",
          activeStripeCheckoutSessionId: "",
        },
      }
    );
    await paymentCollection.updateOne(paymentMatch, {
      $set: {
        stripeCheckoutSessionId: session.id,
        stripePaymentIntentId: intentId,
        stripeEventId: event.id,
        stripeSessionStatus: session.status,
        status: "paid",
        paidAt: now,
        updatedAt: now,
      },
    });
    return;
  }

  const isExpired = event.type === "checkout.session.expired";
  await paymentCollection.updateOne(paymentMatch, {
    $set: {
      stripeCheckoutSessionId: session.id,
      stripeEventId: event.id,
      stripeSessionStatus: session.status,
      status: "failed",
      updatedAt: now,
    },
  });
  await bookingCollection.updateOne(
    {
      _id: bookingId,
      paymentStatus: { $ne: "paid" },
      activeStripeCheckoutSessionId: session.id,
    },
    {
      $set: {
        paymentStatus: isExpired ? "unpaid" : "failed",
        updatedAt: now,
      },
      $unset: { activeStripeCheckoutSessionId: "" },
    }
  );
}

export async function stripeWebhookHandler(
  req: Request,
  res: Response
): Promise<void> {
  const stripe = getStripeClient();
  const signature = req.headers["stripe-signature"];
  if (!stripe || !env.stripeWebhookSecret) {
    res.status(503).json({ success: false, message: "Stripe Test Mode webhook is not configured." });
    return;
  }
  if (!Buffer.isBuffer(req.body) || typeof signature !== "string") {
    res.status(400).json({ success: false, message: "Invalid Stripe webhook request." });
    return;
  }

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(
      req.body,
      signature,
      env.stripeWebhookSecret
    );
  } catch {
    res.status(400).json({ success: false, message: "Invalid Stripe webhook signature." });
    return;
  }

  try {
    if (
      event.type === "checkout.session.completed" ||
      event.type === "checkout.session.async_payment_succeeded"
    ) {
      await handleStripeCheckoutEvent(
        event,
        event.data.object as Stripe.Checkout.Session,
        true
      );
    } else if (
      event.type === "checkout.session.async_payment_failed" ||
      event.type === "checkout.session.expired"
    ) {
      await handleStripeCheckoutEvent(
        event,
        event.data.object as Stripe.Checkout.Session,
        false
      );
    }
    res.json({ received: true });
  } catch (error) {
    console.error(
      "Stripe webhook processing failed:",
      error instanceof Error ? error.name : "UnknownError"
    );
    res.status(500).json({ success: false, message: "Stripe webhook processing failed." });
  }
}

function getSSLBaseUrl() {
  return env.sslcommerzIsLive
    ? "https://securepay.sslcommerz.com"
    : "https://sandbox.sslcommerz.com";
}

// POST /api/payments/stripe/checkout-session - Customer starts a one-time Stripe payment.
router.post(
  "/stripe/checkout-session",
  verifyAuth,
  requireRole("customer"),
  async (req: Request, res: Response) => {
    const stripe = getStripeClient();
    if (!stripe) {
      res.status(503).json({ success: false, message: "Stripe Test Mode is not configured on the server." });
      return;
    }

    const { bookingId } = req.body || {};
    if (!bookingId || !ObjectId.isValid(String(bookingId))) {
      res.status(400).json({ success: false, message: "Valid bookingId is required." });
      return;
    }

    const db = getDB();
    const id = new ObjectId(String(bookingId));
    const booking = await db.collection("bookings").findOne({ _id: id });
    if (!booking) {
      res.status(404).json({ success: false, message: "Booking not found." });
      return;
    }
    if (booking.customerId !== req.user!.id) {
      res.status(403).json({ success: false, message: "You can only pay for your own bookings." });
      return;
    }
    if (booking.bookingStatus !== "completed") {
      res.status(400).json({
        success: false,
        message: "Payment is only allowed after the event is marked as Completed.",
      });
      return;
    }
    if (booking.paymentStatus === "paid") {
      res.status(409).json({ success: false, message: "This booking has already been paid." });
      return;
    }

    try {
      const payments = db.collection("payments");
      const existingPaid = await payments.findOne({ bookingId: id, status: "paid" });
      if (existingPaid) {
        res.status(409).json({ success: false, message: "A verified payment already exists." });
        return;
      }

      const amountInPaisa = stripeAmountFromBDT(Number(booking.totalAmount));
      if (amountInPaisa === null) {
        res.status(400).json({ success: false, message: "Booking amount is outside Stripe's supported range." });
        return;
      }
      const amount = amountInPaisa / 100;
      const lockId = crypto.randomUUID();
      const now = new Date();
      const lockResult = await db.collection("bookings").updateOne(
        {
          _id: id,
          bookingStatus: "completed",
          paymentStatus: { $ne: "paid" },
          $or: [
            { stripeCheckoutLockExpiresAt: { $exists: false } },
            { stripeCheckoutLockExpiresAt: { $lte: now } },
          ],
        },
        {
          $set: {
            stripeCheckoutLockId: lockId,
            stripeCheckoutLockExpiresAt: new Date(now.getTime() + 120_000),
          },
        }
      );

      if (lockResult.modifiedCount !== 1) {
        const existing = await findReusableStripeSession(db, stripe, id);
        if (existing && "checkoutUrl" in existing) {
          res.json({ success: true, checkoutUrl: existing.checkoutUrl });
          return;
        }
        res.status(409).json({
          success: false,
          message:
            existing && "processing" in existing
              ? "Payment is being confirmed. Please refresh shortly."
              : "A payment session is already being created. Please try again shortly.",
        });
        return;
      }

      try {
        const existing = await findReusableStripeSession(db, stripe, id);
        if (existing && "checkoutUrl" in existing) {
          res.json({ success: true, checkoutUrl: existing.checkoutUrl });
          return;
        }
        if (existing && "processing" in existing) {
          res.status(409).json({
            success: false,
            message: "Payment is being confirmed. Please refresh shortly.",
          });
          return;
        }

        const paymentAttemptId = crypto.randomUUID();
        const paymentResult = await payments.insertOne({
          transactionId: `STRIPE-${paymentAttemptId}`,
          stripePaymentAttemptId: paymentAttemptId,
          bookingId: id,
          packageTitle: String(booking.packageTitle || "Catering booking"),
          customerId: req.user!.id,
          customerName: req.user!.name,
          customerEmail: req.user!.email,
          managerId: String(booking.managerId),
          managerName: String(booking.managerName),
          amount,
          stripeAmount: amountInPaisa,
          currency: "BDT",
          paymentProvider: "stripe",
          paymentMethod: "Stripe",
          status: "pending",
          createdAt: now,
          updatedAt: now,
        });

        let session: Stripe.Checkout.Session;
        try {
          const metadata = {
            bookingId: id.toString(),
            customerId: req.user!.id,
            paymentAttemptId,
          };
          session = await stripe.checkout.sessions.create(
            {
              mode: "payment",
              line_items: [
                {
                  price_data: {
                    currency: "bdt",
                    product_data: {
                      name: String(booking.packageTitle || "Catering booking").slice(0, 127),
                    },
                    unit_amount: amountInPaisa,
                  },
                  quantity: 1,
                },
              ],
              customer_email: booking.customerEmail || req.user!.email || undefined,
              success_url: `${env.clientUrl.replace(/\/$/, "")}/dashboard/customer/bookings/${id}?payment=success`,
              cancel_url: `${env.clientUrl.replace(/\/$/, "")}/dashboard/customer/bookings/${id}?payment=cancelled`,
              metadata,
              payment_intent_data: { metadata },
            },
            { idempotencyKey: `caterpro-checkout-${paymentAttemptId}` }
          );
        } catch (error) {
          await payments.updateOne(
            { _id: paymentResult.insertedId, status: { $ne: "paid" } },
            { $set: { status: "failed", updatedAt: new Date() } }
          );
          throw error;
        }

        const updatedPayment = await payments.updateOne(
          { _id: paymentResult.insertedId, status: { $ne: "paid" } },
          {
            $set: {
              transactionId: session.id,
              stripeCheckoutSessionId: session.id,
              stripeSessionStatus: session.status,
              stripeSessionExpiresAt: session.expires_at
                ? new Date(session.expires_at * 1000)
                : undefined,
              updatedAt: new Date(),
            },
          }
        );

        if (updatedPayment.matchedCount) {
          await db.collection("bookings").updateOne(
            { _id: id, paymentStatus: { $ne: "paid" } },
            {
              $set: {
                paymentStatus: "pending",
                activeStripeCheckoutSessionId: session.id,
                updatedAt: new Date(),
              },
            }
          );
        }

        res.json({ success: true, checkoutUrl: session.url });
      } finally {
        await db.collection("bookings").updateOne(
          { _id: id, stripeCheckoutLockId: lockId },
          {
            $unset: {
              stripeCheckoutLockId: "",
              stripeCheckoutLockExpiresAt: "",
            },
          }
        );
      }
    } catch (error) {
      console.error(
        "Stripe Checkout session creation failed:",
        error instanceof Error ? error.name : "UnknownError"
      );
      if (!res.headersSent) {
        res.status(502).json({ success: false, message: "Could not start Stripe Checkout." });
      }
    }
  }
);

// POST /api/payments/init - Customer initiates SSLCommerz payment ONLY after booking is Completed
router.post(
  "/init",
  verifyAuth,
  requireRole("customer"),
  async (req: Request, res: Response) => {
    try {
      const { bookingId } = req.body;
      if (!bookingId || !ObjectId.isValid(String(bookingId))) {
        res.status(400).json({ success: false, message: "Valid bookingId is required." });
        return;
      }

      if (!env.sslcommerzStoreId || !env.sslcommerzStorePasswd) {
        res.status(500).json({
          success: false,
          message: "Payment gateway credentials are not configured on the server.",
        });
        return;
      }

      const db = getDB();
      const booking = await db
        .collection("bookings")
        .findOne({ _id: new ObjectId(String(bookingId)) });

      if (!booking) {
        res.status(404).json({ success: false, message: "Booking not found." });
        return;
      }

      if (booking.customerId !== req.user!.id) {
        res.status(403).json({
          success: false,
          message: "Forbidden: You can only pay for your own bookings.",
        });
        return;
      }

      if (booking.bookingStatus !== "completed") {
        res.status(400).json({
          success: false,
          message:
            "Payment is only allowed after the Catering Manager marks the event as Completed.",
        });
        return;
      }

      if (booking.paymentStatus === "paid") {
        res.status(409).json({
          success: false,
          message: "This booking has already been paid.",
        });
        return;
      }

      // Check existing paid transaction to prevent duplicate payments
      const existingPaid = await db.collection("payments").findOne({
        bookingId: booking._id,
        status: "paid",
      });
      if (existingPaid) {
        res.status(409).json({
          success: false,
          message: "A verified payment already exists for this booking.",
        });
        return;
      }

      const transactionId = `CAT-${Date.now()}-${crypto
        .randomBytes(3)
        .toString("hex")
        .toUpperCase()}`;

      const amount = Number(booking.totalAmount);
      const serverBase = env.betterAuthUrl.replace(/\/$/, "");

      const formData = new URLSearchParams({
        store_id: env.sslcommerzStoreId,
        store_passwd: env.sslcommerzStorePasswd,
        total_amount: String(amount),
        currency: "BDT",
        tran_id: transactionId,
        success_url: `${serverBase}/api/payments/success?tran_id=${transactionId}`,
        fail_url: `${serverBase}/api/payments/fail?tran_id=${transactionId}`,
        cancel_url: `${serverBase}/api/payments/cancel?tran_id=${transactionId}`,
        ipn_url: `${serverBase}/api/payments/ipn`,
        shipping_method: "NO",
        product_name: String(booking.packageTitle),
        product_category: String(booking.categoryName || "Catering"),
        product_profile: "general",
        cus_name: req.user!.name || "Customer",
        cus_email: req.user!.email || "customer@example.com",
        cus_add1: String(booking.eventLocation || "Dhaka"),
        cus_city: "Dhaka",
        cus_country: "Bangladesh",
        cus_phone: "01700000000",
      });

      const sslResponse = await fetch(
        `${getSSLBaseUrl()}/gwprocess/v4/api.php`,
        {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: formData.toString(),
        }
      );

      const sslData = (await sslResponse.json()) as {
        status?: string;
        GatewayPageURL?: string;
        failedreason?: string;
      };

      if (sslData.status !== "SUCCESS" || !sslData.GatewayPageURL) {
        res.status(502).json({
          success: false,
          message:
            sslData.failedreason || "Failed to initialize SSLCommerz session.",
        });
        return;
      }

      await db.collection("payments").insertOne({
        transactionId,
        bookingId: booking._id,
        packageTitle: String(booking.packageTitle),
        customerId: req.user!.id,
        customerName: req.user!.name,
        customerEmail: req.user!.email,
        managerId: String(booking.managerId),
        managerName: String(booking.managerName),
        amount,
        currency: "BDT",
        paymentMethod: "SSLCommerz",
        status: "pending",
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      await db.collection("bookings").updateOne(
        { _id: booking._id },
        { $set: { paymentStatus: "pending", updatedAt: new Date() } }
      );

      res.json({
        success: true,
        gatewayUrl: sslData.GatewayPageURL,
        transactionId,
      });
    } catch (error) {
      console.error("SSLCommerz init error:", error);
      res.status(500).json({
        success: false,
        message: "Payment initialization failed.",
      });
    }
  }
);

async function verifyWithSSLCommerz(valId: string) {
  const url = `${getSSLBaseUrl()}/validator/api/validationserverAPI.php?val_id=${encodeURIComponent(
    valId
  )}&store_id=${encodeURIComponent(
    env.sslcommerzStoreId
  )}&store_passwd=${encodeURIComponent(env.sslcommerzStorePasswd)}&format=json`;

  const response = await fetch(url);
  return (await response.json()) as {
    status?: string;
    tran_id?: string;
    amount?: string;
    card_type?: string;
    bank_tran_id?: string;
  };
}

// POST /api/payments/success - SSLCommerz success callback with server-side validation
router.post("/success", async (req: Request, res: Response) => {
  const clientBase = env.clientUrl.replace(/\/$/, "");
  try {
    const tranId = String(req.query.tran_id || req.body?.tran_id || "");
    const valId = String(req.body?.val_id || "");

    const db = getDB();
    const payment = await db.collection("payments").findOne({ transactionId: tranId });
    if (!payment) {
      res.redirect(`${clientBase}/dashboard/customer/bookings?payment=not_found`);
      return;
    }

    // Prevent duplicate verification updates
    if (payment.status === "paid") {
      res.redirect(
        `${clientBase}/dashboard/customer/bookings/${payment.bookingId}?payment=success`
      );
      return;
    }

    let verified = false;
    let cardType = String(req.body?.card_type || "SSLCommerz");

    if (valId) {
      const validation = await verifyWithSSLCommerz(valId);
      const validStatuses = ["VALID", "VALIDATED"];
      if (
        validation.status &&
        validStatuses.includes(validation.status) &&
        validation.tran_id === tranId &&
        Number(validation.amount) >= Number(payment.amount)
      ) {
        verified = true;
        cardType = validation.card_type || cardType;
      }
    }

    if (!verified) {
      await db.collection("payments").updateOne(
        { _id: payment._id },
        { $set: { status: "failed", updatedAt: new Date() } }
      );
      await db.collection("bookings").updateOne(
        { _id: payment.bookingId },
        { $set: { paymentStatus: "failed", updatedAt: new Date() } }
      );
      res.redirect(
        `${clientBase}/dashboard/customer/bookings/${payment.bookingId}?payment=failed`
      );
      return;
    }

    await db.collection("payments").updateOne(
      { _id: payment._id },
      {
        $set: {
          status: "paid",
          valId,
          paymentMethod: cardType,
          paidAt: new Date(),
          updatedAt: new Date(),
        },
      }
    );

    await db.collection("bookings").updateOne(
      { _id: payment.bookingId },
      {
        $set: {
          paymentStatus: "paid",
          transactionId: tranId,
          paidAt: new Date(),
          updatedAt: new Date(),
        },
      }
    );

    res.redirect(
      `${clientBase}/dashboard/customer/bookings/${payment.bookingId}?payment=success`
    );
  } catch (error) {
    console.error("Payment success handler error:", error);
    res.redirect(`${clientBase}/dashboard/customer/bookings?payment=error`);
  }
});

// POST /api/payments/fail
router.post("/fail", async (req: Request, res: Response) => {
  const clientBase = env.clientUrl.replace(/\/$/, "");
  try {
    const tranId = String(req.query.tran_id || req.body?.tran_id || "");
    const db = getDB();
    const payment = await db.collection("payments").findOne({ transactionId: tranId });
    if (payment && payment.status !== "paid") {
      await db.collection("payments").updateOne(
        { _id: payment._id },
        { $set: { status: "failed", updatedAt: new Date() } }
      );
      await db.collection("bookings").updateOne(
        { _id: payment.bookingId },
        { $set: { paymentStatus: "failed", updatedAt: new Date() } }
      );
      res.redirect(
        `${clientBase}/dashboard/customer/bookings/${payment.bookingId}?payment=failed`
      );
      return;
    }
    res.redirect(`${clientBase}/dashboard/customer/bookings?payment=failed`);
  } catch {
    res.redirect(`${clientBase}/dashboard/customer/bookings?payment=failed`);
  }
});

// POST /api/payments/cancel
router.post("/cancel", async (req: Request, res: Response) => {
  const clientBase = env.clientUrl.replace(/\/$/, "");
  try {
    const tranId = String(req.query.tran_id || req.body?.tran_id || "");
    const db = getDB();
    const payment = await db.collection("payments").findOne({ transactionId: tranId });
    if (payment && payment.status !== "paid") {
      await db.collection("payments").updateOne(
        { _id: payment._id },
        { $set: { status: "failed", updatedAt: new Date() } }
      );
      await db.collection("bookings").updateOne(
        { _id: payment.bookingId },
        { $set: { paymentStatus: "unpaid", updatedAt: new Date() } }
      );
      res.redirect(
        `${clientBase}/dashboard/customer/bookings/${payment.bookingId}?payment=cancelled`
      );
      return;
    }
    res.redirect(`${clientBase}/dashboard/customer/bookings?payment=cancelled`);
  } catch {
    res.redirect(`${clientBase}/dashboard/customer/bookings?payment=cancelled`);
  }
});

// POST /api/payments/ipn - Instant Payment Notification receiver
router.post("/ipn", async (req: Request, res: Response) => {
  res.json({ received: true });
});

// GET /api/payments/my - Customer payment history
router.get(
  "/my",
  verifyAuth,
  requireRole("customer"),
  async (req: Request, res: Response) => {
    try {
      const db = getDB();
      const payments = await db
        .collection("payments")
        .find({ customerId: req.user!.id })
        .sort({ createdAt: -1 })
        .toArray();
      res.json({ success: true, data: payments });
    } catch {
      res.status(500).json({ success: false, message: "Failed to fetch payments." });
    }
  }
);

// GET /api/payments/manager - Manager payment & revenue records
router.get(
  "/manager",
  verifyAuth,
  requireRole("manager"),
  async (req: Request, res: Response) => {
    try {
      const db = getDB();
      const [payments, awaitingPayment] = await Promise.all([
        db
          .collection("payments")
          .find({ managerId: req.user!.id })
          .sort({ createdAt: -1 })
          .toArray(),
        db
          .collection("bookings")
          .find({
            managerId: req.user!.id,
            bookingStatus: "completed",
            paymentStatus: { $ne: "paid" },
          })
          .sort({ updatedAt: -1 })
          .toArray(),
      ]);

      const totalReceived = payments
        .filter((p) => p.status === "paid")
        .reduce((sum, p) => sum + Number(p.amount || 0), 0);
      const pendingAmount = awaitingPayment.reduce(
        (sum, b) => sum + Number(b.totalAmount || 0),
        0
      );

      res.json({
        success: true,
        data: {
          payments,
          awaitingPayment,
          summary: {
            totalReceived,
            pendingAmount,
            successfulTransactions: payments.filter((p) => p.status === "paid").length,
          },
        },
      });
    } catch {
      res.status(500).json({
        success: false,
        message: "Failed to fetch manager payment records.",
      });
    }
  }
);

// GET /api/payments/admin - Admin monitors all transactions
router.get(
  "/admin",
  verifyAuth,
  requireRole("admin"),
  async (_req: Request, res: Response) => {
    try {
      const db = getDB();
      const [payments, awaitingPayment] = await Promise.all([
        db.collection("payments").find({}).sort({ createdAt: -1 }).toArray(),
        db
          .collection("bookings")
          .find({
            bookingStatus: "completed",
            paymentStatus: { $ne: "paid" },
          })
          .sort({ updatedAt: -1 })
          .toArray(),
      ]);

      const totalRevenue = payments
        .filter((p) => p.status === "paid")
        .reduce((sum, p) => sum + Number(p.amount || 0), 0);

      res.json({
        success: true,
        data: {
          payments,
          awaitingPayment,
          totalRevenue,
        },
      });
    } catch {
      res.status(500).json({
        success: false,
        message: "Failed to fetch platform transactions.",
      });
    }
  }
);

export default router;
