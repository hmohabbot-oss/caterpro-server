# CaterPro — Server (Backend API)

Backend REST API for **CaterPro**, a full-stack Catering Service Management Platform built with Express.js, TypeScript, MongoDB, BetterAuth, SSLCommerz Sandbox, and Google Gemini API.

## Live URL
- API Base URL: `https://YOUR_SERVER_VERCEL_URL`

## Key Features
- Role-based Authentication & Authorization (`admin`, `manager`, `customer`) using BetterAuth + JWT
- Catering Packages CRUD with **embedded menu items**
- Backend-driven search, category filter, price/rating sort, and pagination
- 4-step booking lifecycle (`Pending` → `Confirmed` → `Preparation` → `In Progress` → `Completed`)
- Authoritative server-side total calculation (`pricePerPerson × guestCount`)
- **Pay After Service Completion** with SSLCommerz Sandbox & server-side payment validation
- MongoDB Aggregation Pipelines for Admin & Manager dashboard analytics
- Grounded **CaterPro Assistant** AI chatbot powered by Gemini API

## Tech Stack & Core Packages
- Node.js, Express.js (v5), TypeScript
- MongoDB Native Driver
- BetterAuth (JWT + Google OAuth support)
- SSLCommerz Sandbox API
- `@google/genai` (Gemini API)
- `cors`, `dotenv`, `zod`

## Demo Credentials
- **Admin:** `admin@caterpro.com` / `Admin@1234`
- **Manager:** `royal@caterpro.com` / `Manager@1234`
- **Customer:** `customer@caterpro.com` / `Customer@1234`

## Run Locally
1. `npm install`
2. Copy `.env.example` to `.env` and fill in your values
3. `npm run seed` (optional: seeds sample categories, packages, users & reviews)
4. `npm run dev`