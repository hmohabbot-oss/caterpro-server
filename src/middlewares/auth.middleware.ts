import { Request, Response, NextFunction } from "express";
import { createLocalJWKSet, jwtVerify } from "jose";
import { fromNodeHeaders } from "better-auth/node";
import { ObjectId } from "mongodb";
import { auth } from "../config/auth.js";
import { getDB } from "../config/db.js";
import { AccountStatus, UserRole } from "../types/index.js";

async function findUserInDB(userId: string) {
  const db = getDB();
  const usersCollection = db.collection("user");

  if (ObjectId.isValid(userId)) {
    const byObjId = await usersCollection.findOne({ _id: new ObjectId(userId) });
    if (byObjId) return byObjId;
  }
  return usersCollection.findOne({ id: userId });
}

export async function verifyAuth(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    let userId: string | null = null;
    let email = "";
    let name = "";

    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith("Bearer ")) {
      const token = authHeader.slice(7).trim();
      if (token) {
        const jwks = await auth.api.getJwks();
        const localJWKS = createLocalJWKSet(jwks);
        const { payload } = await jwtVerify(token, localJWKS);
        userId = (payload.sub as string) || (payload.id as string) || null;
        email = (payload.email as string) || "";
        name = (payload.name as string) || "";
      }
    }

    // Fallback to BetterAuth session cookie if Bearer token is not provided
    if (!userId) {
      const session = await auth.api.getSession({
        headers: fromNodeHeaders(req.headers),
      });
      if (session?.user) {
        userId = session.user.id;
        email = session.user.email;
        name = session.user.name;
      }
    }

    if (!userId) {
      res.status(401).json({
        success: false,
        message: "Unauthorized: Valid authentication token is required.",
      });
      return;
    }

    const dbUser = await findUserInDB(userId);
    if (!dbUser) {
      res.status(401).json({
        success: false,
        message: "Unauthorized: User account not found.",
      });
      return;
    }

    const status = (dbUser.status as AccountStatus) || "active";
    if (status === "inactive") {
      res.status(403).json({
        success: false,
        message: "Account is deactivated. Please contact the Admin.",
      });
      return;
    }

    req.user = {
      id: dbUser._id ? dbUser._id.toString() : userId,
      email: (dbUser.email as string) || email,
      name: (dbUser.name as string) || name,
      role: (dbUser.role as UserRole) || "customer",
      status,
      image: dbUser.image as string | undefined,
    };

    next();
  } catch (error) {
    console.error("Auth verification error:", error);
    res.status(401).json({
      success: false,
      message: "Unauthorized: Invalid or expired token.",
    });
  }
}

export function requireRole(...allowedRoles: UserRole[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({
        success: false,
        message: "Unauthorized: Authentication required.",
      });
      return;
    }

    if (!allowedRoles.includes(req.user.role)) {
      res.status(403).json({
        success: false,
        message: `Forbidden: Access restricted to ${allowedRoles.join(" or ")}.`,
      });
      return;
    }

    next();
  };
}