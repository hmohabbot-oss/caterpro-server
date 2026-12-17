import { Router, Request, Response } from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { verifyAuth, requireRole } from "../middlewares/auth.middleware.js";
import { BookingStatus } from "../types/index.js";

const router = Router();

const VALID_WORKFLOW_NEXT: Record<string, BookingStatus[]> = {
  pending: ["confirmed", "rejected"],
  confirmed: ["preparation"],
  preparation: ["in_progress"],
  in_progress: ["completed"],
};

// POST /api/bookings - Customer submits a booking request
router.post(
  "/",
  verifyAuth,
  requireRole("customer"),
  async (req: Request, res: Response) => {
    try {
      const { packageId, eventDate, eventLocation, guestCount, specialInstructions } =
        req.body;

      if (!packageId || !ObjectId.isValid(String(packageId))) {
        res.status(400).json({ success: false, message: "Valid packageId is required." });
        return;
      }
      if (!eventDate || !eventLocation || !String(eventLocation).trim()) {
        res.status(400).json({
          success: false,
          message: "Event date and location are required.",
        });
        return;
      }

      const parsedDate = new Date(String(eventDate));
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      if (Number.isNaN(parsedDate.getTime()) || parsedDate < today) {
        res.status(400).json({
          success: false,
          message: "Event date must be today or a future date.",
        });
        return;
      }

      const guests = Math.floor(Number(guestCount));
      if (Number.isNaN(guests) || guests < 1) {
        res.status(400).json({
          success: false,
          message: "Guest count must be a valid positive number.",
        });
        return;
      }

      const db = getDB();
      // Always fetch authoritative fixed price from DB (ignore any frontend price)
      const pkg = await db.collection("packages").findOne({
        _id: new ObjectId(String(packageId)),
        isAvailable: true,
        isDeleted: { $ne: true },
      });

      if (!pkg) {
        res.status(404).json({
          success: false,
          message: "Catering package not found or currently unavailable.",
        });
        return;
      }

      if (guests < Number(pkg.minGuests)) {
        res.status(400).json({
          success: false,
          message: `Minimum guest requirement for this package is ${pkg.minGuests}.`,
        });
        return;
      }

      const pricePerPerson = Number(pkg.pricePerPerson);
      const totalAmount = pricePerPerson * guests;

      const newBooking = {
        packageId: pkg._id,
        packageTitle: String(pkg.title),
        packageImage: String(pkg.image),
        categoryName: String(pkg.categoryName),
        includedMenuItems: Array.isArray(pkg.menuItems) ? pkg.menuItems : [],
        customerId: req.user!.id,
        customerName: req.user!.name,
        customerEmail: req.user!.email,
        managerId: String(pkg.managerId),
        managerName: String(pkg.managerName),
        businessName: String(pkg.businessName || pkg.managerName),
        eventDate: parsedDate,
        eventLocation: String(eventLocation).trim(),
        guestCount: guests,
        specialInstructions:
          typeof specialInstructions === "string"
            ? specialInstructions.trim()
            : "",
        pricePerPerson,
        totalAmount,
        bookingStatus: "pending" as BookingStatus,
        paymentStatus: "unpaid",
        hasReviewed: false,
        statusHistory: [
          {
            status: "pending",
            updatedBy: req.user!.id,
            updatedAt: new Date(),
            note: "Booking request submitted by customer.",
          },
        ],
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const result = await db.collection("bookings").insertOne(newBooking);

      res.status(201).json({
        success: true,
        message: "Booking request submitted successfully.",
        data: { _id: result.insertedId, ...newBooking },
      });
    } catch (error) {
      console.error("Create booking error:", error);
      res.status(500).json({
        success: false,
        message: "Failed to submit booking request.",
      });
    }
  }
);

// GET /api/bookings/my - Logged-in Customer's bookings
router.get(
  "/my",
  verifyAuth,
  requireRole("customer"),
  async (req: Request, res: Response) => {
    try {
      const db = getDB();
      const bookings = await db
        .collection("bookings")
        .find({ customerId: req.user!.id })
        .sort({ createdAt: -1 })
        .toArray();

      res.json({ success: true, data: bookings });
    } catch (error) {
      console.error("Get customer bookings error:", error);
      res.status(500).json({
        success: false,
        message: "Failed to fetch your bookings.",
      });
    }
  }
);

// GET /api/bookings/manager - Logged-in Catering Manager's bookings
router.get(
  "/manager",
  verifyAuth,
  requireRole("manager"),
  async (req: Request, res: Response) => {
    try {
      const db = getDB();
      const status = typeof req.query.status === "string" ? req.query.status.trim() : "";
      const filter: Record<string, unknown> = { managerId: req.user!.id };

      if (status && status !== "all") {
        if (status === "confirmed_group") {
          filter.bookingStatus = {
            $in: ["confirmed", "preparation", "in_progress", "completed"],
          };
        } else {
          filter.bookingStatus = status;
        }
      }

      const bookings = await db
        .collection("bookings")
        .find(filter)
        .sort({ createdAt: -1 })
        .toArray();

      res.json({ success: true, data: bookings });
    } catch (error) {
      console.error("Get manager bookings error:", error);
      res.status(500).json({
        success: false,
        message: "Failed to fetch manager bookings.",
      });
    }
  }
);

// GET /api/bookings/admin - Admin views all bookings with filters
router.get(
  "/admin",
  verifyAuth,
  requireRole("admin"),
  async (req: Request, res: Response) => {
    try {
      const db = getDB();
      const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
      const managerId = typeof req.query.managerId === "string" ? req.query.managerId.trim() : "";
      const bookingStatus = typeof req.query.bookingStatus === "string" ? req.query.bookingStatus.trim() : "";
      const paymentStatus = typeof req.query.paymentStatus === "string" ? req.query.paymentStatus.trim() : "";

      const filter: Record<string, unknown> = {};
      if (search) {
        filter.$or = [
          { customerName: { $regex: search, $options: "i" } },
          { customerEmail: { $regex: search, $options: "i" } },
          { packageTitle: { $regex: search, $options: "i" } },
        ];
      }
      if (managerId && managerId !== "all") filter.managerId = managerId;
      if (bookingStatus && bookingStatus !== "all") filter.bookingStatus = bookingStatus;
      if (paymentStatus && paymentStatus !== "all") filter.paymentStatus = paymentStatus;

      const bookings = await db
        .collection("bookings")
        .find(filter)
        .sort({ createdAt: -1 })
        .toArray();

      res.json({ success: true, data: bookings });
    } catch (error) {
      console.error("Get admin bookings error:", error);
      res.status(500).json({
        success: false,
        message: "Failed to fetch platform bookings.",
      });
    }
  }
);

// GET /api/bookings/:id - Single booking details (strict ownership check)
router.get("/:id", verifyAuth, async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    if (!ObjectId.isValid(id)) {
      res.status(400).json({ success: false, message: "Invalid booking ID." });
      return;
    }

    const db = getDB();
    const booking = await db.collection("bookings").findOne({ _id: new ObjectId(id) });

    if (!booking) {
      res.status(404).json({ success: false, message: "Booking not found." });
      return;
    }

    const isOwner = booking.customerId === req.user!.id;
    const isManager = booking.managerId === req.user!.id;
    const isAdmin = req.user!.role === "admin";

    if (!isOwner && !isManager && !isAdmin) {
      res.status(403).json({
        success: false,
        message: "Forbidden: You do not have access to this booking.",
      });
      return;
    }

    const payment = await db
      .collection("payments")
      .findOne({ bookingId: new ObjectId(id), status: "paid" });

    res.json({
      success: true,
      data: {
        ...booking,
        paymentInfo: payment || null,
      },
    });
  } catch (error) {
    console.error("Get booking details error:", error);
    res.status(500).json({
      success: false,
      message: "Failed to fetch booking details.",
    });
  }
});

// PATCH /api/bookings/:id/cancel - Customer cancels own pending booking
router.patch(
  "/:id/cancel",
  verifyAuth,
  requireRole("customer"),
  async (req: Request, res: Response) => {
    try {
      const id = String(req.params.id);
      if (!ObjectId.isValid(id)) {
        res.status(400).json({ success: false, message: "Invalid booking ID." });
        return;
      }

      const db = getDB();
      const booking = await db.collection("bookings").findOne({ _id: new ObjectId(id) });
      if (!booking) {
        res.status(404).json({ success: false, message: "Booking not found." });
        return;
      }

      if (booking.customerId !== req.user!.id) {
        res.status(403).json({
          success: false,
          message: "Forbidden: You can only cancel your own bookings.",
        });
        return;
      }

      if (booking.bookingStatus !== "pending") {
        res.status(400).json({
          success: false,
          message: "Only pending booking requests can be cancelled.",
        });
        return;
      }

      const updated = await db.collection("bookings").findOneAndUpdate(
        { _id: new ObjectId(id) },
        {
          $set: { bookingStatus: "cancelled", updatedAt: new Date() },
          $push: {
            statusHistory: {
              status: "cancelled",
              updatedBy: req.user!.id,
              updatedAt: new Date(),
              note: "Cancelled by customer.",
            },
          } as never,
        },
        { returnDocument: "after" }
      );

      res.json({
        success: true,
        message: "Booking request cancelled.",
        data: updated,
      });
    } catch (error) {
      console.error("Cancel booking error:", error);
      res.status(500).json({
        success: false,
        message: "Failed to cancel booking.",
      });
    }
  }
);

// PATCH /api/bookings/:id/status - Manager updates event status workflow
router.patch(
  "/:id/status",
  verifyAuth,
  requireRole("manager"),
  async (req: Request, res: Response) => {
    try {
      const id = String(req.params.id);
      const { status, note } = req.body;

      if (!ObjectId.isValid(id)) {
        res.status(400).json({ success: false, message: "Invalid booking ID." });
        return;
      }

      const nextStatus = String(status || "") as BookingStatus;
      const db = getDB();
      const booking = await db.collection("bookings").findOne({ _id: new ObjectId(id) });

      if (!booking) {
        res.status(404).json({ success: false, message: "Booking not found." });
        return;
      }

      if (booking.managerId !== req.user!.id) {
        res.status(403).json({
          success: false,
          message: "Forbidden: You can only update your own assigned bookings.",
        });
        return;
      }

      const currentStatus = String(booking.bookingStatus);
      const allowedNext = VALID_WORKFLOW_NEXT[currentStatus] || [];

      if (!allowedNext.includes(nextStatus)) {
        res.status(400).json({
          success: false,
          message: `Invalid transition from '${currentStatus}' to '${nextStatus}'.`,
        });
        return;
      }

      const updated = await db.collection("bookings").findOneAndUpdate(
        { _id: new ObjectId(id) },
        {
          $set: { bookingStatus: nextStatus, updatedAt: new Date() },
          $push: {
            statusHistory: {
              status: nextStatus,
              updatedBy: req.user!.id,
              updatedAt: new Date(),
              note:
                typeof note === "string" && note.trim()
                  ? note.trim()
                  : `Status updated to ${nextStatus} by Catering Manager.`,
            },
          } as never,
        },
        { returnDocument: "after" }
      );

      res.json({
        success: true,
        message: `Booking status updated to ${nextStatus}.`,
        data: updated,
      });
    } catch (error) {
      console.error("Update booking status error:", error);
      res.status(500).json({
        success: false,
        message: "Failed to update booking status.",
      });
    }
  }
);

export default router;