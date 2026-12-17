import { Router, Request, Response } from "express";
import { ObjectId } from "mongodb";
import crypto from "crypto";
import { getDB } from "../config/db.js";
import { verifyAuth, requireRole } from "../middlewares/auth.middleware.js";
import { MenuItem } from "../types/index.js";

const router = Router();

function sanitizeMenuItems(rawItems: unknown): MenuItem[] {
  if (!Array.isArray(rawItems)) return [];
  return rawItems
    .filter(
      (item): item is Record<string, unknown> =>
        typeof item === "object" && item !== null && Boolean(item.name)
    )
    .map((item) => ({
      id:
        typeof item.id === "string" && item.id.trim()
          ? item.id.trim()
          : crypto.randomUUID(),
      name: String(item.name).trim(),
      description:
        typeof item.description === "string" ? item.description.trim() : "",
      category:
        typeof item.category === "string" && item.category.trim()
          ? item.category.trim()
          : "Main Course",
      image: typeof item.image === "string" ? item.image.trim() : "",
    }));
}

// GET /api/packages/featured - Featured packages for Home Page
router.get("/featured", async (_req: Request, res: Response) => {
  try {
    const db = getDB();
    const packages = await db
      .collection("packages")
      .find({ isAvailable: true, isFeatured: true, isDeleted: { $ne: true } })
      .sort({ createdAt: -1 })
      .limit(6)
      .toArray();

    res.json({
      success: true,
      data: packages,
    });
  } catch (error) {
    console.error("Get featured packages error:", error);
    res.status(500).json({
      success: false,
      message: "Failed to fetch featured packages.",
    });
  }
});

// GET /api/packages/my - Logged-in Catering Manager's own packages
router.get(
  "/my",
  verifyAuth,
  requireRole("manager"),
  async (req: Request, res: Response) => {
    try {
      const db = getDB();
      const packages = await db
        .collection("packages")
        .find({ managerId: req.user!.id, isDeleted: { $ne: true } })
        .sort({ createdAt: -1 })
        .toArray();

      res.json({
        success: true,
        data: packages,
      });
    } catch (error) {
      console.error("Get manager packages error:", error);
      res.status(500).json({
        success: false,
        message: "Failed to fetch your packages.",
      });
    }
  }
);

// GET /api/packages - Challenge 1: Backend search, filter, sort & pagination
router.get("/", async (req: Request, res: Response) => {
  try {
    const db = getDB();
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
    const category = typeof req.query.category === "string" ? req.query.category.trim() : "";
    const minPrice = Number(req.query.minPrice);
    const maxPrice = Number(req.query.maxPrice);
    const sortParam = typeof req.query.sort === "string" ? req.query.sort : "newest";
    const includeHidden = req.query.includeHidden === "true";

    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 9));
    const skip = (page - 1) * limit;

    const filter: Record<string, unknown> = {
      isDeleted: { $ne: true },
    };

    if (!includeHidden) {
      filter.isAvailable = true;
    }

    if (search) {
      filter.$or = [
        { title: { $regex: search, $options: "i" } },
        { description: { $regex: search, $options: "i" } },
        { categoryName: { $regex: search, $options: "i" } },
      ];
    }

    if (category && category !== "all") {
      if (ObjectId.isValid(category)) {
        filter.categoryId = new ObjectId(category);
      } else {
        filter.categoryName = { $regex: `^${category}$`, $options: "i" };
      }
    }

    if (!Number.isNaN(minPrice) && minPrice >= 0 && req.query.minPrice !== "") {
      filter.pricePerPerson = {
        ...((filter.pricePerPerson as object) || {}),
        $gte: minPrice,
      };
    }

    if (!Number.isNaN(maxPrice) && maxPrice > 0 && req.query.maxPrice !== "") {
      filter.pricePerPerson = {
        ...((filter.pricePerPerson as object) || {}),
        $lte: maxPrice,
      };
    }

    let sortQuery: Record<string, 1 | -1> = { createdAt: -1 };
    if (sortParam === "price_asc") {
      sortQuery = { pricePerPerson: 1 };
    } else if (sortParam === "price_desc") {
      sortQuery = { pricePerPerson: -1 };
    }

    const [total, packages] = await Promise.all([
      db.collection("packages").countDocuments(filter),
      db
        .collection("packages")
        .find(filter)
        .sort(sortQuery)
        .skip(skip)
        .limit(limit)
        .toArray(),
    ]);

    res.json({
      success: true,
      data: packages,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit) || 1,
      },
    });
  } catch (error) {
    console.error("Get packages error:", error);
    res.status(500).json({
      success: false,
      message: "Failed to fetch catering packages.",
    });
  }
});

// GET /api/packages/:id - Full package details with manager business info
router.get("/:id", async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    if (!ObjectId.isValid(id)) {
      res.status(400).json({ success: false, message: "Invalid package ID." });
      return;
    }

    const db = getDB();
    const pkg = await db.collection("packages").findOne({
      _id: new ObjectId(id),
      isDeleted: { $ne: true },
    });

    if (!pkg) {
      res.status(404).json({ success: false, message: "Package not found." });
      return;
    }

    let managerInfo: Record<string, unknown> | null = null;
    if (pkg.managerId) {
      const userQuery = ObjectId.isValid(pkg.managerId)
        ? { _id: new ObjectId(pkg.managerId) }
        : { id: pkg.managerId };
      const manager = await db.collection("user").findOne(userQuery, {
        projection: {
          name: 1,
          email: 1,
          phone: 1,
          address: 1,
          image: 1,
          businessName: 1,
          businessDescription: 1,
          businessImage: 1,
        },
      });
      managerInfo = manager;
    }

    res.json({
      success: true,
      data: {
        ...pkg,
        manager: managerInfo,
      },
    });
  } catch (error) {
    console.error("Get package details error:", error);
    res.status(500).json({
      success: false,
      message: "Failed to fetch package details.",
    });
  }
});

// POST /api/packages - Catering Manager creates a package with embedded menu items
router.post(
  "/",
  verifyAuth,
  requireRole("manager"),
  async (req: Request, res: Response) => {
    try {
      const {
        title,
        description,
        categoryId,
        image,
        pricePerPerson,
        minGuests,
        additionalInfo,
        menuItems,
        isAvailable,
      } = req.body;

      if (!title || !description || !categoryId || !image) {
        res.status(400).json({
          success: false,
          message: "Title, description, category, and image are required.",
        });
        return;
      }

      const price = Number(pricePerPerson);
      const minGuestCount = Number(minGuests);
      if (Number.isNaN(price) || price <= 0) {
        res.status(400).json({
          success: false,
          message: "Price per person must be a positive number.",
        });
        return;
      }
      if (Number.isNaN(minGuestCount) || minGuestCount < 1) {
        res.status(400).json({
          success: false,
          message: "Minimum guest count must be at least 1.",
        });
        return;
      }

      if (!ObjectId.isValid(String(categoryId))) {
        res.status(400).json({ success: false, message: "Invalid category ID." });
        return;
      }

      const db = getDB();
      const category = await db
        .collection("categories")
        .findOne({ _id: new ObjectId(String(categoryId)) });
      if (!category) {
        res.status(404).json({ success: false, message: "Category not found." });
        return;
      }

      const cleanedMenu = sanitizeMenuItems(menuItems);
      if (cleanedMenu.length === 0) {
        res.status(400).json({
          success: false,
          message: "Please add at least one menu item to the package.",
        });
        return;
      }

      const managerDoc = await db.collection("user").findOne(
        ObjectId.isValid(req.user!.id)
          ? { _id: new ObjectId(req.user!.id) }
          : { id: req.user!.id }
      );

      const newPackage = {
        title: String(title).trim(),
        description: String(description).trim(),
        categoryId: category._id,
        categoryName: String(category.name),
        managerId: req.user!.id,
        managerName: req.user!.name,
        businessName: (managerDoc?.businessName as string) || req.user!.name,
        image: String(image).trim(),
        pricePerPerson: price,
        minGuests: minGuestCount,
        additionalInfo:
          typeof additionalInfo === "string" ? additionalInfo.trim() : "",
        menuItems: cleanedMenu,
        isAvailable: typeof isAvailable === "boolean" ? isAvailable : true,
        isFeatured: false,
        isDeleted: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const result = await db.collection("packages").insertOne(newPackage);

      res.status(201).json({
        success: true,
        message: "Catering package created successfully.",
        data: { _id: result.insertedId, ...newPackage },
      });
    } catch (error) {
      console.error("Create package error:", error);
      res.status(500).json({
        success: false,
        message: "Failed to create catering package.",
      });
    }
  }
);

// PATCH /api/packages/:id - Manager updates own package, or Admin updates any package
router.patch(
  "/:id",
  verifyAuth,
  requireRole("manager", "admin"),
  async (req: Request, res: Response) => {
    try {
      const id = String(req.params.id);
      if (!ObjectId.isValid(id)) {
        res.status(400).json({ success: false, message: "Invalid package ID." });
        return;
      }

      const db = getDB();
      const existing = await db.collection("packages").findOne({
        _id: new ObjectId(id),
        isDeleted: { $ne: true },
      });

      if (!existing) {
        res.status(404).json({ success: false, message: "Package not found." });
        return;
      }

      if (req.user!.role === "manager" && existing.managerId !== req.user!.id) {
        res.status(403).json({
          success: false,
          message: "Forbidden: You can only update your own packages.",
        });
        return;
      }

      const {
        title,
        description,
        categoryId,
        image,
        pricePerPerson,
        minGuests,
        additionalInfo,
        menuItems,
        isAvailable,
        isFeatured,
      } = req.body;

      const updates: Record<string, unknown> = { updatedAt: new Date() };

      if (typeof title === "string" && title.trim()) updates.title = title.trim();
      if (typeof description === "string" && description.trim()) {
        updates.description = description.trim();
      }
      if (typeof image === "string" && image.trim()) updates.image = image.trim();
      if (typeof additionalInfo === "string") {
        updates.additionalInfo = additionalInfo.trim();
      }
      if (typeof isAvailable === "boolean") updates.isAvailable = isAvailable;
      if (req.user!.role === "admin" && typeof isFeatured === "boolean") {
        updates.isFeatured = isFeatured;
      }

      if (pricePerPerson !== undefined) {
        const price = Number(pricePerPerson);
        if (Number.isNaN(price) || price <= 0) {
          res.status(400).json({
            success: false,
            message: "Price per person must be a positive number.",
          });
          return;
        }
        updates.pricePerPerson = price;
      }

      if (minGuests !== undefined) {
        const minG = Number(minGuests);
        if (Number.isNaN(minG) || minG < 1) {
          res.status(400).json({
            success: false,
            message: "Minimum guest count must be at least 1.",
          });
          return;
        }
        updates.minGuests = minG;
      }

      if (categoryId && ObjectId.isValid(String(categoryId))) {
        const category = await db
          .collection("categories")
          .findOne({ _id: new ObjectId(String(categoryId)) });
        if (!category) {
          res.status(404).json({ success: false, message: "Category not found." });
          return;
        }
        updates.categoryId = category._id;
        updates.categoryName = String(category.name);
      }

      if (menuItems !== undefined) {
        const cleanedMenu = sanitizeMenuItems(menuItems);
        if (cleanedMenu.length === 0) {
          res.status(400).json({
            success: false,
            message: "Package must contain at least one menu item.",
          });
          return;
        }
        updates.menuItems = cleanedMenu;
      }

      const updated = await db
        .collection("packages")
        .findOneAndUpdate(
          { _id: new ObjectId(id) },
          { $set: updates },
          { returnDocument: "after" }
        );

      res.json({
        success: true,
        message: "Package updated successfully.",
        data: updated,
      });
    } catch (error) {
      console.error("Update package error:", error);
      res.status(500).json({
        success: false,
        message: "Failed to update package.",
      });
    }
  }
);

// DELETE /api/packages/:id - Soft-delete if bookings exist, hard-delete otherwise
router.delete(
  "/:id",
  verifyAuth,
  requireRole("manager", "admin"),
  async (req: Request, res: Response) => {
    try {
      const id = String(req.params.id);
      if (!ObjectId.isValid(id)) {
        res.status(400).json({ success: false, message: "Invalid package ID." });
        return;
      }

      const db = getDB();
      const existing = await db.collection("packages").findOne({
        _id: new ObjectId(id),
        isDeleted: { $ne: true },
      });

      if (!existing) {
        res.status(404).json({ success: false, message: "Package not found." });
        return;
      }

      if (req.user!.role === "manager" && existing.managerId !== req.user!.id) {
        res.status(403).json({
          success: false,
          message: "Forbidden: You can only delete your own packages.",
        });
        return;
      }

      const bookingCount = await db
        .collection("bookings")
        .countDocuments({ packageId: new ObjectId(id) });

      if (bookingCount > 0) {
        await db.collection("packages").updateOne(
          { _id: new ObjectId(id) },
          { $set: { isDeleted: true, isAvailable: false, updatedAt: new Date() } }
        );
        res.json({
          success: true,
          message:
            "Package archived safely to preserve existing booking records.",
        });
        return;
      }

      await db.collection("packages").deleteOne({ _id: new ObjectId(id) });
      res.json({
        success: true,
        message: "Package deleted successfully.",
      });
    } catch (error) {
      console.error("Delete package error:", error);
      res.status(500).json({
        success: false,
        message: "Failed to delete package.",
      });
    }
  }
);

export default router;