import { Router, Request, Response } from "express";
import { getDB } from "../config/db.js";
import { verifyAuth, requireRole } from "../middlewares/auth.middleware.js";

const router = Router();

// GET /api/analytics/customer - Customer Dashboard Overview
router.get(
  "/customer",
  verifyAuth,
  requireRole("customer"),
  async (req: Request, res: Response) => {
    try {
      const db = getDB();
      const customerId = req.user!.id;

      const [summaryResult, recentBookings] = await Promise.all([
        db
          .collection("bookings")
          .aggregate([
            { $match: { customerId } },
            {
              $group: {
                _id: null,
                totalBookings: { $sum: 1 },
                pendingRequests: {
                  $sum: { $cond: [{ $eq: ["$bookingStatus", "pending"] }, 1, 0] },
                },
                confirmedBookings: {
                  $sum: {
                    $cond: [
                      {
                        $in: ["$bookingStatus", ["confirmed", "preparation", "in_progress"]],
                      },
                      1,
                      0,
                    ],
                  },
                },
                completedEvents: {
                  $sum: { $cond: [{ $eq: ["$bookingStatus", "completed"] }, 1, 0] },
                },
                totalAmountPaid: {
                  $sum: {
                    $cond: [{ $eq: ["$paymentStatus", "paid"] }, "$totalAmount", 0],
                  },
                },
              },
            },
          ])
          .toArray(),
        db
          .collection("bookings")
          .find({ customerId })
          .sort({ createdAt: -1 })
          .limit(5)
          .toArray(),
      ]);

      const stats = summaryResult[0] || {
        totalBookings: 0,
        pendingRequests: 0,
        confirmedBookings: 0,
        completedEvents: 0,
        totalAmountPaid: 0,
      };

      res.json({
        success: true,
        data: {
          stats,
          recentBookings,
        },
      });
    } catch (error) {
      console.error("Customer analytics error:", error);
      res.status(500).json({
        success: false,
        message: "Failed to load customer analytics.",
      });
    }
  }
);

// GET /api/analytics/manager - Catering Manager Dashboard Overview
router.get(
  "/manager",
  verifyAuth,
  requireRole("manager"),
  async (req: Request, res: Response) => {
    try {
      const db = getDB();
      const managerId = req.user!.id;

      const [
        totalPackages,
        bookingStatsArr,
        statusDistribution,
        monthlyRevenue,
        awaitingPaymentCount,
      ] = await Promise.all([
        db
          .collection("packages")
          .countDocuments({ managerId, isDeleted: { $ne: true } }),
        db
          .collection("bookings")
          .aggregate([
            { $match: { managerId } },
            {
              $group: {
                _id: null,
                totalRequests: { $sum: 1 },
                confirmedBookings: {
                  $sum: {
                    $cond: [
                      {
                        $in: ["$bookingStatus", ["confirmed", "preparation", "in_progress"]],
                      },
                      1,
                      0,
                    ],
                  },
                },
                completedEvents: {
                  $sum: { $cond: [{ $eq: ["$bookingStatus", "completed"] }, 1, 0] },
                },
                totalRevenue: {
                  $sum: {
                    $cond: [{ $eq: ["$paymentStatus", "paid"] }, "$totalAmount", 0],
                  },
                },
                successfulTransactions: {
                  $sum: { $cond: [{ $eq: ["$paymentStatus", "paid"] }, 1, 0] },
                },
              },
            },
          ])
          .toArray(),
        db
          .collection("bookings")
          .aggregate([
            { $match: { managerId } },
            { $group: { _id: "$bookingStatus", count: { $sum: 1 } } },
            { $project: { _id: 0, status: "$_id", count: 1 } },
          ])
          .toArray(),
        db
          .collection("payments")
          .aggregate([
            { $match: { managerId, status: "paid" } },
            {
              $group: {
                _id: {
                  year: { $year: "$createdAt" },
                  month: { $month: "$createdAt" },
                },
                revenue: { $sum: "$amount" },
                transactions: { $sum: 1 },
              },
            },
            { $sort: { "_id.year": 1, "_id.month": 1 } },
            {
              $project: {
                _id: 0,
                label: {
                  $concat: [
                    { $toString: "$_id.year" },
                    "-",
                    { $toString: "$_id.month" },
                  ],
                },
                revenue: 1,
                transactions: 1,
              },
            },
          ])
          .toArray(),
        db.collection("bookings").countDocuments({
          managerId,
          bookingStatus: "completed",
          paymentStatus: { $ne: "paid" },
        }),
      ]);

      const bookingStats = bookingStatsArr[0] || {
        totalRequests: 0,
        confirmedBookings: 0,
        completedEvents: 0,
        totalRevenue: 0,
        successfulTransactions: 0,
      };

      res.json({
        success: true,
        data: {
          stats: {
            totalPackages,
            ...bookingStats,
            awaitingPaymentCount,
          },
          statusDistribution,
          monthlyRevenue,
        },
      });
    } catch (error) {
      console.error("Manager analytics error:", error);
      res.status(500).json({
        success: false,
        message: "Failed to load manager analytics.",
      });
    }
  }
);

// GET /api/analytics/admin - Platform-wide aggregation analytics
router.get(
  "/admin",
  verifyAuth,
  requireRole("admin"),
  async (_req: Request, res: Response) => {
    try {
      const db = getDB();

      const [
        totalCustomers,
        totalManagers,
        totalPackages,
        bookingStatsArr,
        statusDistribution,
        monthlyRevenue,
        popularPackages,
        bookingsPerManager,
        awaitingPaymentCount,
      ] = await Promise.all([
        db.collection("user").countDocuments({ role: "customer" }),
        db.collection("user").countDocuments({ role: "manager" }),
        db.collection("packages").countDocuments({ isDeleted: { $ne: true } }),
        db
          .collection("bookings")
          .aggregate([
            {
              $group: {
                _id: null,
                totalBookings: { $sum: 1 },
                totalCompletedEvents: {
                  $sum: { $cond: [{ $eq: ["$bookingStatus", "completed"] }, 1, 0] },
                },
                totalRevenueReceived: {
                  $sum: {
                    $cond: [{ $eq: ["$paymentStatus", "paid"] }, "$totalAmount", 0],
                  },
                },
              },
            },
          ])
          .toArray(),
        db
          .collection("bookings")
          .aggregate([
            { $group: { _id: "$bookingStatus", count: { $sum: 1 } } },
            { $project: { _id: 0, status: "$_id", count: 1 } },
          ])
          .toArray(),
        db
          .collection("payments")
          .aggregate([
            { $match: { status: "paid" } },
            {
              $group: {
                _id: {
                  year: { $year: "$createdAt" },
                  month: { $month: "$createdAt" },
                },
                revenue: { $sum: "$amount" },
                transactions: { $sum: 1 },
              },
            },
            { $sort: { "_id.year": 1, "_id.month": 1 } },
            {
              $project: {
                _id: 0,
                label: {
                  $concat: [
                    { $toString: "$_id.year" },
                    "-",
                    { $toString: "$_id.month" },
                  ],
                },
                revenue: 1,
                transactions: 1,
              },
            },
          ])
          .toArray(),
        db
          .collection("bookings")
          .aggregate([
            {
              $group: {
                _id: "$packageId",
                packageTitle: { $first: "$packageTitle" },
                categoryName: { $first: "$categoryName" },
                bookings: { $sum: 1 },
                revenue: {
                  $sum: {
                    $cond: [{ $eq: ["$paymentStatus", "paid"] }, "$totalAmount", 0],
                  },
                },
              },
            },
            { $sort: { bookings: -1 } },
            { $limit: 5 },
          ])
          .toArray(),
        db
          .collection("bookings")
          .aggregate([
            {
              $group: {
                _id: "$managerId",
                managerName: { $first: "$managerName" },
                businessName: { $first: "$businessName" },
                totalBookings: { $sum: 1 },
                revenue: {
                  $sum: {
                    $cond: [{ $eq: ["$paymentStatus", "paid"] }, "$totalAmount", 0],
                  },
                },
              },
            },
            { $sort: { totalBookings: -1 } },
          ])
          .toArray(),
        db.collection("bookings").countDocuments({
          bookingStatus: "completed",
          paymentStatus: { $ne: "paid" },
        }),
      ]);

      const bookingStats = bookingStatsArr[0] || {
        totalBookings: 0,
        totalCompletedEvents: 0,
        totalRevenueReceived: 0,
      };

      res.json({
        success: true,
        data: {
          stats: {
            totalCustomers,
            totalManagers,
            totalPackages,
            ...bookingStats,
            awaitingPaymentCount,
          },
          statusDistribution,
          monthlyRevenue,
          popularPackages,
          bookingsPerManager,
        },
      });
    } catch (error) {
      console.error("Admin analytics error:", error);
      res.status(500).json({
        success: false,
        message: "Failed to load admin analytics.",
      });
    }
  }
);

export default router;