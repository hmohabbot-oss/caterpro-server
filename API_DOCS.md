# CaterPro API Documentation

Base URL (Local): `http://localhost:5000`

## Health & Auth
- `GET /` — Server status check
- `ALL /api/auth/*` — BetterAuth endpoints (Register, Login, Logout, Google OAuth, Session, JWT Token)

## Public Endpoints
- `GET /api/categories` — List all catering categories
- `GET /api/packages` — Search, filter (`category`, `minPrice`, `maxPrice`), sort, and paginate catering packages
- `GET /api/packages/:id` — Single package details with embedded `menuItems`
- `GET /api/reviews` — Public customer reviews
- `POST /api/ai/chat` — **CaterPro Assistant** (Gemini API grounded in live package catalog)

## Customer Endpoints (`customer`)
- `POST /api/bookings` — Create booking (server computes `pricePerPerson × guestCount`)
- `GET /api/bookings/my` — List logged-in customer's bookings
- `GET /api/bookings/:id` — Single booking details
- `POST /api/payments/init` — Initiate SSLCommerz Sandbox payment (only when booking status is `completed`)
- `POST /api/reviews` — Submit review for a completed booking

## Catering Manager Endpoints (`manager`)
- `GET /api/manager/packages` — List own catering packages
- `POST /api/packages` — Create package with embedded `menuItems`
- `PATCH /api/packages/:id` — Update package & embedded `menuItems`
- `DELETE /api/packages/:id` — Delete/soft-delete package
- `GET /api/manager/bookings` — View incoming booking requests
- `PATCH /api/bookings/:id/status` — Advance status (`confirmed` / `rejected` / `preparation` / `in_progress` / `completed`)
- `GET /api/analytics/manager` — Manager analytics (MongoDB Aggregation)

## Admin Endpoints (`admin`)
- `GET /api/admin/users` — List all users (managers & customers)
- `PATCH /api/admin/users/:id/status` — Suspend / activate user
- `POST /api/categories` — Create category
- `DELETE /api/categories/:id` — Delete category
- `GET /api/admin/packages` — Manage all packages (featured / visibility)
- `GET /api/admin/bookings` — View all bookings
- `GET /api/admin/transactions` — View all payment transactions
- `GET /api/analytics/admin` — Platform analytics (MongoDB Aggregation)