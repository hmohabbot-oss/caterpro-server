import express, { Request, Response } from "express";
import cors from "cors";
import { toNodeHandler } from "better-auth/node";
import { env } from "./config/env.js";
import { connectDB } from "./config/db.js";
import { auth } from "./config/auth.js";
import { verifyAuth, requireRole } from "./middlewares/auth.middleware.js";
import categoryRoutes from "./routes/category.routes.js";
import packageRoutes from "./routes/package.routes.js";
import bookingRoutes from "./routes/booking.routes.js";
import paymentRoutes, { stripeWebhookHandler } from "./routes/payment.routes.js";
import reviewRoutes from "./routes/review.routes.js";
import adminRoutes from "./routes/admin.routes.js";
import managerRoutes from "./routes/manager.routes.js";
import analyticsRoutes from "./routes/analytics.routes.js";
import aiRoutes from "./routes/ai.routes.js";

const app = express();

// 1. CORS configuration
app.use(
  cors({
    origin: [env.clientUrl, "http://localhost:3000"],
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  })
);

app.get("/", (_req: Request, res: Response) => {
  res.json({
    success: true,
    message: "CaterPro Server is running!",
  });
});

// Vercel may reuse this module across requests, so establish the shared connection
// before Better Auth or any route accesses MongoDB on each invocation.
app.use(async (_req: Request, res: Response, next) => {
  try {
    await connectDB();
    next();
  } catch {
    res.status(500).json({
      success: false,
      message: "Database connection failed.",
    });
  }
});

// 2. Mount BetterAuth BEFORE body parsers (Express v5 wildcard syntax)
app.all("/api/auth/*splat", toNodeHandler(auth));

// Stripe signature verification requires the original bytes, before express.json().
app.post(
  "/api/payments/stripe/webhook",
  express.raw({ type: "application/json", limit: "1mb" }),
  stripeWebhookHandler
);

// 3. Body parsers (urlencoded is required for SSLCommerz POST callbacks)
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true }));

// 4. Health check routes
app.get("/api/health", async (_req: Request, res: Response) => {
  try {
    await connectDB();
    res.json({
      success: true,
      status: "healthy",
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      status: "unhealthy",
      error: error instanceof Error ? error.message : "Database error",
    });
  }
});

// 5. Protected auth test routes
app.get("/api/me", verifyAuth, (req: Request, res: Response) => {
  res.json({ success: true, user: req.user });
});

app.get(
  "/api/admin/ping",
  verifyAuth,
  requireRole("admin"),
  (req: Request, res: Response) => {
    res.json({
      success: true,
      message: "Admin RBAC verified!",
      admin: req.user,
    });
  }
);

// 6. Feature API routes
app.use("/api/categories", categoryRoutes);
app.use("/api/packages", packageRoutes);
app.use("/api/bookings", bookingRoutes);
app.use("/api/payments", paymentRoutes);
app.use("/api/reviews", reviewRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api", managerRoutes);
app.use("/api/analytics", analyticsRoutes);
app.use("/api/ai", aiRoutes);

// 7. Global 404 fallback for unknown API routes
app.use((_req: Request, res: Response) => {
  res.status(404).json({
    success: false,
    message: "API route not found.",
  });
});

async function startServer() {
  try {
    await connectDB();
    app.listen(env.port, () => {
      console.log(`CaterPro server listening on http://localhost:${env.port}`);
    });
  } catch (error) {
    console.error("Failed to start server:", error);
    process.exit(1);
  }
}

if (process.env.VERCEL !== "1") {
  startServer();
}

export default app;
