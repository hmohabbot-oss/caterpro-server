import { Router, Request, Response } from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { verifyAuth, requireRole } from "../middlewares/auth.middleware.js";

const router = Router();

// GET /api/reviews - Dynamic customer testimonials for Home Page
router.get("/", async (_req: Request, res: Response) => {
  try {
    const db = getDB();
    const reviews = await db
      .collection("reviews")
      .find({})
      .sort({ createdAt: -1 })
      .limit(12)
      .toArray();
    res.json({ success: true, data: reviews });
  } catch {
    res.status(500).json({ success: false, message: "Failed to fetch reviews." });
  }
});

// POST /api/reviews - Customer submits a review for a completed & paid booking
router.post(
  "/",
  verifyAuth,
  requireRole("customer"),
  async (req: Request, res: Response) => {
    try {
      const { bookingId, rating, comment } = req.body;
      if (!bookingId || !ObjectId.isValid(String(bookingId))) {
        res.status(400).json({ success: false, message: "Valid bookingId is required." });
        return;
      }

      const numRating = Number(rating);
      if (Number.isNaN(numRating) || numRating < 1 || numRating > 5) {
        res.status(400).json({
          success: false,
          message: "Rating must be between 1 and 5.",
        });
        return;
      }

      if (!comment || typeof comment !== "string" || !comment.trim()) {
        res.status(400).json({ success: false, message: "Review comment is required." });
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
        res.status(403).json({ success: false, message: "Forbidden." });
        return;
      }
      if (booking.bookingStatus !== "completed" || booking.paymentStatus !== "paid") {
        res.status(400).json({
          success: false,
          message: "You can only review a completed and paid catering service.",
        });
        return;
      }
      if (booking.hasReviewed) {
        res.status(409).json({
          success: false,
          message: "You have already submitted a review for this booking.",
        });
        return;
      }

      const newReview = {
        bookingId: booking._id,
        packageId: booking.packageId,
        packageTitle: String(booking.packageTitle),
        customerId: req.user!.id,
        customerName: req.user!.name,
        customerImage: req.user!.image || "",
        rating: Math.round(numRating),
        comment: comment.trim(),
        createdAt: new Date(),
      };

      const result = await db.collection("reviews").insertOne(newReview);
      await db
        .collection("bookings")
        .updateOne({ _id: booking._id }, { $set: { hasReviewed: true } });

      res.status(201).json({
        success: true,
        message: "Thank you for your review!",
        data: { _id: result.insertedId, ...newReview },
      });
    } catch (error) {
      console.error("Create review error:", error);
      res.status(500).json({ success: false, message: "Failed to submit review." });
    }
  }
);

export default router;