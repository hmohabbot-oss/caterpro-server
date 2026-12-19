import { betterAuth } from "better-auth";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import { jwt } from "better-auth/plugins";
import { waitUntil } from "@vercel/functions";
import { env } from "./env.js";
import { mongoClient } from "./db.js";
import { sendPasswordResetEmail } from "./email.js";

// The adapter is constructed at module load, before Vercel's request-time
// connection middleware runs. This handle still uses the shared MongoClient.
const db = mongoClient.db(env.dbName);

const normalizedClientUrl = env.clientUrl.replace(/\/$/, "");
const trustedOrigins = Array.from(
  new Set([normalizedClientUrl, "http://localhost:3000"].filter(Boolean))
);
const isHttps = env.betterAuthUrl.startsWith("https://");

export const auth = betterAuth({
  database: mongodbAdapter(db, {
    client: mongoClient,
  }),
  secret: env.betterAuthSecret,
  baseURL: env.betterAuthUrl,
  trustedOrigins,
  advanced: {
    backgroundTasks: {
      handler: (promise) => {
        const task = promise.catch((error: unknown) => {
          console.error(
            "Better Auth background task failed:",
            error instanceof Error ? error.name : "UnknownError"
          );
        });
        if (process.env.VERCEL === "1") waitUntil(task);
        else void task;
      },
    },
    defaultCookieAttributes: {
      sameSite: isHttps ? "none" : "lax",
      secure: isHttps,
    },
  },
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 6,
    resetPasswordTokenExpiresIn: 60 * 60,
    sendResetPassword: async ({ user, url }) => {
      await sendPasswordResetEmail(user.email, user.name, url);
    },
  },
  ...(env.googleClientId && env.googleClientSecret
    ? {
      socialProviders: {
        google: {
          clientId: env.googleClientId,
          clientSecret: env.googleClientSecret,
        },
      },
    }
    : {}),
  user: {
    additionalFields: {
      role: {
        type: "string",
        defaultValue: "customer",
        input: false, // Prevents users from self-assigning admin/manager role
      },
      status: {
        type: "string",
        defaultValue: "active",
        input: false,
      },
      phone: {
        type: "string",
        required: false,
      },
      address: {
        type: "string",
        required: false,
      },
      businessName: {
        type: "string",
        required: false,
      },
      businessDescription: {
        type: "string",
        required: false,
      },
      businessImage: {
        type: "string",
        required: false,
      },
    },
  },
  plugins: [
    jwt({
      jwt: {
        expirationTime: "7d",
      },
    }),
  ],
});
