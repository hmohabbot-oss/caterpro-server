import { Router, Request, Response } from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { verifyAuth } from "../middlewares/auth.middleware.js";

const router = Router();

function userFilterById(id: string) {
  return ObjectId.isValid(id) ? { _id: new ObjectId(id) } : { id };
}

// GET /api/profile - Fetch logged-in user's full profile
router.get("/profile", verifyAuth, async (req: Request, res: Response) => {
  try {
    const db = getDB();
    const user = await db
      .collection("user")
      .findOne(userFilterById(req.user!.id), { projection: { password: 0 } });

    if (!user) {
      res.status(404).json({ success: false, message: "Profile not found." });
      return;
    }

    res.json({ success: true, data: user });
  } catch (error) {
    console.error("Get profile error:", error);
    res.status(500).json({ success: false, message: "Failed to fetch profile." });
  }
});

// PATCH /api/profile - Update logged-in Customer or Manager profile
router.patch("/profile", verifyAuth, async (req: Request, res: Response) => {
  try {
    const {
      name,
      image,
      phone,
      address,
      businessName,
      businessDescription,
      businessImage,
    } = req.body;

    const updates: Record<string, unknown> = { updatedAt: new Date() };
    if (typeof name === "string" && name.trim()) updates.name = name.trim();
    if (typeof image === "string") updates.image = image.trim();
    if (typeof phone === "string") updates.phone = phone.trim();
    if (typeof address === "string") updates.address = address.trim();

    if (req.user!.role === "manager") {
      if (typeof businessName === "string") {
        updates.businessName = businessName.trim();
      }
      if (typeof businessDescription === "string") {
        updates.businessDescription = businessDescription.trim();
      }
      if (typeof businessImage === "string") {
        updates.businessImage = businessImage.trim();
      }
    }

    const db = getDB();
    const updated = await db
      .collection("user")
      .findOneAndUpdate(
        userFilterById(req.user!.id),
        { $set: updates },
        { returnDocument: "after", projection: { password: 0 } }
      );

    // Keep businessName/managerName synced in manager's packages
    if (req.user!.role === "manager" && (updates.name || updates.businessName)) {
      const pkgSync: Record<string, unknown> = {};
      if (updates.name) pkgSync.managerName = updates.name;
      if (updates.businessName) pkgSync.businessName = updates.businessName;
      await db
        .collection("packages")
        .updateMany({ managerId: req.user!.id }, { $set: pkgSync });
    }

    res.json({
      success: true,
      message: "Profile updated successfully.",
      data: updated,
    });
  } catch (error) {
    console.error("Update profile error:", error);
    res.status(500).json({ success: false, message: "Failed to update profile." });
  }
});

export default router;