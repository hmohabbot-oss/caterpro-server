import { Router, Request, Response } from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { verifyAuth, requireRole } from "../middlewares/auth.middleware.js";
import { UserRole } from "../types/index.js";

const router = Router();

// All routes in this file require Admin role
router.use(verifyAuth, requireRole("admin"));

function userFilterById(id: string) {
  return ObjectId.isValid(id) ? { _id: new ObjectId(id) } : { id };
}

// GET /api/admin/managers - List all catering managers with package & booking counts
router.get("/managers", async (_req: Request, res: Response) => {
  try {
    const db = getDB();
    const managers = await db
      .collection("user")
      .find({ role: "manager" }, { projection: { password: 0 } })
      .sort({ createdAt: -1 })
      .toArray();

    const enriched = await Promise.all(
      managers.map(async (m) => {
        const mId = m._id ? m._id.toString() : String(m.id);
        const [packageCount, bookingCount] = await Promise.all([
          db
            .collection("packages")
            .countDocuments({ managerId: mId, isDeleted: { $ne: true } }),
          db.collection("bookings").countDocuments({ managerId: mId }),
        ]);
        return {
          ...m,
          packageCount,
          bookingCount,
        };
      })
    );

    res.json({ success: true, data: enriched });
  } catch (error) {
    console.error("Admin get managers error:", error);
    res.status(500).json({
      success: false,
      message: "Failed to fetch catering managers.",
    });
  }
});

// GET /api/admin/customers - List/search customers
router.get("/customers", async (req: Request, res: Response) => {
  try {
    const db = getDB();
    const search =
      typeof req.query.search === "string" ? req.query.search.trim() : "";

    const filter: Record<string, unknown> = {};
    if (search) {
      filter.$or = [
        { name: { $regex: search, $options: "i" } },
        { email: { $regex: search, $options: "i" } },
      ];
    }

    const users = await db
      .collection("user")
      .find(filter, { projection: { password: 0 } })
      .sort({ createdAt: -1 })
      .toArray();

    res.json({ success: true, data: users });
  } catch (error) {
    console.error("Admin get customers error:", error);
    res.status(500).json({
      success: false,
      message: "Failed to fetch users.",
    });
  }
});

// PATCH /api/admin/users/:id/role - Authorize/promote user to Admin, Manager, or Customer
router.patch("/users/:id/role", async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const { role } = req.body;
    const validRoles: UserRole[] = ["customer", "manager", "admin"];

    if (!validRoles.includes(role)) {
      res.status(400).json({
        success: false,
        message: "Role must be customer, manager, or admin.",
      });
      return;
    }

    const db = getDB();
    const updated = await db
      .collection("user")
      .findOneAndUpdate(
        userFilterById(id),
        { $set: { role, updatedAt: new Date() } },
        { returnDocument: "after", projection: { password: 0 } }
      );

    if (!updated) {
      res.status(404).json({ success: false, message: "User not found." });
      return;
    }

    res.json({
      success: true,
      message: `User role updated to ${role}.`,
      data: updated,
    });
  } catch (error) {
    console.error("Update user role error:", error);
    res.status(500).json({
      success: false,
      message: "Failed to update user role.",
    });
  }
});

// PATCH /api/admin/users/:id/status - Activate or deactivate account
router.patch("/users/:id/status", async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const { status } = req.body;

    if (status !== "active" && status !== "inactive") {
      res.status(400).json({
        success: false,
        message: "Status must be active or inactive.",
      });
      return;
    }

    if (id === req.user!.id && status === "inactive") {
      res.status(400).json({
        success: false,
        message: "You cannot deactivate your own admin account.",
      });
      return;
    }

    const db = getDB();
    const updated = await db
      .collection("user")
      .findOneAndUpdate(
        userFilterById(id),
        { $set: { status, updatedAt: new Date() } },
        { returnDocument: "after", projection: { password: 0 } }
      );

    if (!updated) {
      res.status(404).json({ success: false, message: "User not found." });
      return;
    }

    res.json({
      success: true,
      message: `Account marked as ${status}.`,
      data: updated,
    });
  } catch (error) {
    console.error("Update user status error:", error);
    res.status(500).json({
      success: false,
      message: "Failed to update account status.",
    });
  }
});

export default router;