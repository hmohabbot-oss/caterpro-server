import dotenv from "dotenv";

dotenv.config();

export const env = {
  port: Number(process.env.PORT) || 5000,
  mongodbUri: process.env.MONGODB_URI || "",
  dbName: process.env.DB_NAME || "caterpro_db",
  betterAuthSecret: process.env.BETTER_AUTH_SECRET || "",
  betterAuthUrl: process.env.BETTER_AUTH_URL || "http://localhost:5000",
  clientUrl: process.env.CLIENT_URL || "http://localhost:3000",
  googleClientId: process.env.GOOGLE_CLIENT_ID || "",
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET || "",
  sslcommerzStoreId: process.env.SSLCOMMERZ_STORE_ID || "",
  sslcommerzStorePasswd: process.env.SSLCOMMERZ_STORE_PASSWD || "",
  sslcommerzIsLive: process.env.SSLCOMMERZ_IS_LIVE === "true",
  stripeSecretKey: process.env.STRIPE_SECRET_KEY || "",
  stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET || "",
  smtpHost: process.env.SMTP_HOST || "",
  smtpPort: Number(process.env.SMTP_PORT) || 587,
  smtpUser: process.env.SMTP_USER || "",
  smtpPassword: process.env.SMTP_PASSWORD || "",
  emailFrom: process.env.EMAIL_FROM || "",
  geminiApiKey: process.env.GEMINI_API_KEY || "",
};

if (!env.mongodbUri) {
  throw new Error("Missing MONGODB_URI in environment variables.");
}
if (!env.betterAuthSecret) {
  throw new Error("Missing BETTER_AUTH_SECRET in environment variables.");
}
