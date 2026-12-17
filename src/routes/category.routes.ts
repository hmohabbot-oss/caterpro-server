import { Router, Request, Response } from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { verifyAuth, requireRole } from "../middlewares/auth.middleware.js";

const router = Router();

// GET /api/categories - Public list of all catering categories
router.get("/", async (_req: Request, res: Response) => {
  try {
    const db = getDB();
    const categories = await db
      .collection("categories")
      .find({})
      .sort({ name: 1 })
      .toArray();

    res.json({
      success: true,
      data: categories,
    });
  } catch (error) {
    console.error("Get categories error:", error);
    res.status(500).json({
      success: false,
      message: "Failed to fetch catering categories.",
    });
  }
});

// POST /api/categories - Admin creates a new category
router.post(
  "/",
  verifyAuth,
  requireRole("admin"),
  async (req: Request, res: Response) => {
    try {
      const { name, description, image, icon } = req.body;

      if (!name || typeof name !== "string" || !name.trim()) {
        res.status(400).json({
          success: false,
          message: "Category name is required.",
        });
        return;
      }

      const db = getDB();
      const existing = await db.collection("categories").findOne({
        name: { $regex: `^${name.trim()}$`, $options: "i" },
      });
      if (existing) {
        res.status(409).json({
          success: false,
          message: "A category with this name already exists.",
        });
        return;
      }

      const newCategory = {
        name: name.trim(),
        description: typeof description === "string" ? description.trim() : "",
        image: typeof image === "string" ? image.trim() : "",
        icon: typeof icon === "string" ? icon.trim() : "Utensils",
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const result = await db.collection("categories").insertOne(newCategory);
      res.status(201).json({
        success: true,
        message: "Category created successfully.",
        data: { _id: result.insertedId, ...newCategory },
      });
    } catch (error) {
      console.error("Create category error:", error);
      res.status(500).json({
        success: false,
        message: "Failed to create category.",
      });
    }
  }
);

// PATCH /api/categories/:id - Admin updates a category
router.patch(
  "/:id",
  verifyAuth,
  requireRole("admin"),
  async (req: Request, res: Response) => {
    try {
      const id = String(req.params.id);
      if (!ObjectId.isValid(id)) {
        res.status(400).json({ success: false, message: "Invalid category ID." });
        return;
      }

      const { name, description, image, icon } = req.body;
      const updates: Record<string, unknown> = { updatedAt: new Date() };

      if (typeof name === "string" && name.trim()) updates.name = name.trim();
      if (typeof description === "string") updates.description = description.trim();
      if (typeof image === "string") updates.image = image.trim();
      if (typeof icon === "string") updates.icon = icon.trim();

      const db = getDB();
      const result = await db
        .collection("categories")
        .findOneAndUpdate(
          { _id: new ObjectId(id) },
          { $set: updates },
          { returnDocument: "after" }
        );

      if (!result) {
        res.status(404).json({ success: false, message: "Category not found." });
        return;
      }

      // Sync categoryName inside packages if renamed
      if (updates.name) {
        await db.collection("packages").updateMany(
          { categoryId: new ObjectId(id) },
          { $set: { categoryName: updates.name } }
        );
      }

      res.json({
        success: true,
        message: "Category updated successfully.",
        data: result,
      });
    } catch (error) {
      console.error("Update category error:", error);
      res.status(500).json({
        success: false,
        message: "Failed to update category.",
      });
    }
  }
);

// DELETE /api/categories/:id - Admin deletes a category
router.delete(
  "/:id",
  verifyAuth,
  requireRole("admin"),
  async (req: Request, res: Response) => {
    try {
      const id = String(req.params.id);
      if (!ObjectId.isValid(id)) {
        res.status(400).json({ success: false, message: "Invalid category ID." });
        return;
      }

      const db = getDB();
      const inUse = await db
        .collection("packages")
        .countDocuments({ categoryId: new ObjectId(id) });

      if (inUse > 0) {
        res.status(409).json({
          success: false,
          message: `Cannot delete category. ${inUse} package(s) are currently using it.`,
        });
        return;
      }

      const result = await db
        .collection("categories")
        .deleteOne({ _id: new ObjectId(id) });

      if (result.deletedCount === 0) {
        res.status(404).json({ success: false, message: "Category not found." });
        return;
      }

      res.json({
        success: true,
        message: "Category deleted successfully.",
      });
    } catch (error) {
      console.error("Delete category error:", error);
      res.status(500).json({
        success: false,
        message: "Failed to delete category.",
      });
    }
  }
);

export default router;