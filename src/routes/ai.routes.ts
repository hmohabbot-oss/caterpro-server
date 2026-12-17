import { Router, Request, Response } from "express";
import { GoogleGenAI } from "@google/genai";
import { env } from "../config/env.js";
import { getDB } from "../config/db.js";

const router = Router();

// POST /api/ai/chat - CaterPro Assistant powered by Gemini API
router.post("/chat", async (req: Request, res: Response) => {
  try {
    const { message } = req.body;
    if (!message || typeof message !== "string" || !message.trim()) {
      res.status(400).json({
        success: false,
        message: "Please provide a message for CaterPro Assistant.",
      });
      return;
    }

    if (!env.geminiApiKey) {
      res.status(503).json({
        success: false,
        message:
          "CaterPro Assistant is currently unavailable because GEMINI_API_KEY is not configured.",
      });
      return;
    }

    const db = getDB();
    const packages = await db
      .collection("packages")
      .find({ isAvailable: true, isDeleted: { $ne: true } })
      .limit(30)
      .toArray();

    const packageCatalog = packages.map((pkg) => ({
      id: pkg._id.toString(),
      title: pkg.title,
      category: pkg.categoryName,
      pricePerPersonBDT: pkg.pricePerPerson,
      minGuests: pkg.minGuests,
      description: pkg.description,
      menuItems: Array.isArray(pkg.menuItems)
        ? pkg.menuItems.map((m: { name: string; category: string }) => `${m.name} (${m.category})`)
        : [],
    }));

    const systemInstruction = `You are "CaterPro Assistant", the helpful AI catering advisor for CaterPro (Catering Service Management Platform in Bangladesh).
STRICT RULES:
1. Only recommend packages that exist in the provided live JSON catalog below.
2. NEVER invent package names, prices, discounts, or availability.
3. Always calculate total cost accurately in BDT: pricePerPersonBDT * guestCount. Check minGuests requirements before recommending.
4. Explain how CaterPro works when asked: Fixed price per person, Pay After Service Completion (customer pays full amount via SSLCommerz only AFTER the manager marks the event as Completed). No advance/partial payment or price negotiation.
5. Keep replies friendly, concise, and easy to read. Reply in the same language the user writes (English or Bangla).

LIVE PACKAGE CATALOG:
${JSON.stringify(packageCatalog, null, 2)}`;

    const ai = new GoogleGenAI({ apiKey: env.geminiApiKey });
    const response = await ai.models.generateContent({
      model: "gemini-3.5-flash-lite",
      contents: message.trim(),
      config: {
        systemInstruction,
      },
    });

    const reply =
      response.text ||
      "Sorry, I could not generate a recommendation right now. Please try again.";

    res.json({
      success: true,
      reply,
    });
  } catch (error) {
    console.error("AI Assistant error:", error);
    const errMessage =
      error instanceof Error ? error.message : "Unknown error";
    res.status(500).json({
      success: false,
      message: "CaterPro Assistant encountered an error. Please try again later.",
      detail: process.env.NODE_ENV !== "production" ? errMessage : undefined,
    });
  }
});

export default router;