import { Router, Request, Response } from "express";
import { ObjectId } from "mongodb";
import crypto from "crypto";
import { env } from "../config/env.js";
import { getDB } from "../config/db.js";
import { verifyAuth, requireRole } from "../middlewares/auth.middleware.js";

const router = Router();

function getSSLBaseUrl() {
  return env.sslcommerzIsLive
    ? "https://securepay.sslcommerz.com"
    : "https://sandbox.sslcommerz.com";
}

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