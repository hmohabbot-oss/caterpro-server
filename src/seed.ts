import crypto from "crypto";
import { ObjectId } from "mongodb";
import { connectDB } from "./config/db.js";
import { auth } from "./config/auth.js";

async function ensureUser(
  db: Awaited<ReturnType<typeof connectDB>>,
  {
    name,
    email,
    password,
    role,
    phone,
    address,
    businessName,
    businessDescription,
  }: {
    name: string;
    email: string;
    password: string;
    role: "admin" | "manager" | "customer";
    phone: string;
    address: string;
    businessName?: string;
    businessDescription?: string;
  }
) {
  const users = db.collection("user");
  let existing = await users.findOne({ email });

  if (!existing) {
    await auth.api.signUpEmail({
      body: { name, email, password },
    });
    existing = await users.findOne({ email });
  }

  if (existing) {
    await users.updateOne(
      { _id: existing._id },
      {
        $set: {
          role,
          status: "active",
          phone,
          address,
          ...(businessName ? { businessName } : {}),
          ...(businessDescription ? { businessDescription } : {}),
          updatedAt: new Date(),
        },
      }
    );
    return existing._id.toString();
  }
  throw new Error(`Failed to create demo user: ${email}`);
}

async function seed() {
  try {
    const db = await connectDB();
    console.log("Seeding CaterPro database...");

    // 1. Seed Demo Users
    await ensureUser(db, {
      name: "CaterPro Admin",
      email: "admin@caterpro.com",
      password: "Admin@1234",
      role: "admin",
      phone: "01711000001",
      address: "Gulshan-2, Dhaka",
    });

    const manager1Id = await ensureUser(db, {
      name: "Rafiq Hasan",
      email: "royal@caterpro.com",
      password: "Manager@1234",
      role: "manager",
      phone: "01711000002",
      address: "Banani, Dhaka",
      businessName: "Royal Feast Catering",
      businessDescription:
        "Premium Bangladeshi & Continental wedding and corporate catering with over 10 years of event hospitality.",
    });

    const manager2Id = await ensureUser(db, {
      name: "Nusrat Jahan",
      email: "spice@caterpro.com",
      password: "Manager@1234",
      role: "manager",
      phone: "01711000003",
      address: "Dhanmondi, Dhaka",
      businessName: "Spice & Saffron Kitchen",
      businessDescription:
        "Modern catering crafted for birthdays, outdoor gatherings, and intimate family celebrations.",
    });

    const customerId = await ensureUser(db, {
      name: "Tanvir Ahmed",
      email: "customer@caterpro.com",
      password: "Customer@1234",
      role: "customer",
      phone: "01711000004",
      address: "Mirpur DOHS, Dhaka",
    });

    // 2. Seed Categories
    const categoryData = [
      {
        name: "Wedding Catering",
        description: "Grand royal menus crafted for weddings and receptions.",
        image:
          "https://images.unsplash.com/photo-1555244162-803834f70033?w=800&q=80",
        icon: "HeartHandshake",
      },
      {
        name: "Corporate Catering",
        description: "Punctual, polished buffet and boxed meals for offices.",
        image:
          "https://images.unsplash.com/photo-1528605248644-14dd04022da1?w=800&q=80",
        icon: "Briefcase",
      },
      {
        name: "Birthday Party Catering",
        description: "Crowd-favorite snacks, live platters, and celebration cakes.",
        image:
          "https://images.unsplash.com/photo-1530103862676-de8c9debad1d?w=800&q=80",
        icon: "Cake",
      },
      {
        name: "Outdoor Event Catering",
        description: "BBQ grills, live counters, and fresh setups for open venues.",
        image:
          "https://images.unsplash.com/photo-1544025162-d76694265947?w=800&q=80",
        icon: "Flame",
      },
      {
        name: "Family Gathering Catering",
        description: "Warm home-style feasts for anniversaries and family dinners.",
        image:
          "https://images.unsplash.com/photo-1504674900247-0877df9cc836?w=800&q=80",
        icon: "Users",
      },
    ];

    const categoryMap = new Map<string, ObjectId>();
    for (const cat of categoryData) {
      const existing = await db.collection("categories").findOne({ name: cat.name });
      if (existing) {
        categoryMap.set(cat.name, existing._id);
      } else {
        const res = await db.collection("categories").insertOne({
          ...cat,
          createdAt: new Date(),
          updatedAt: new Date(),
        });
        categoryMap.set(cat.name, res.insertedId);
      }
    }

    // 3. Seed Packages (only if empty)
    const pkgCount = await db.collection("packages").countDocuments({});
    if (pkgCount === 0) {
      const packages = [
        {
          title: "Royal Kacchi Wedding Feast",
          description:
            "Signature Old Dhaka style mutton kacchi biryani feast with classic accompaniments and traditional desserts.",
          categoryName: "Wedding Catering",
          managerId: manager1Id,
          managerName: "Rafiq Hasan",
          businessName: "Royal Feast Catering",
          image:
            "https://images.unsplash.com/photo-1563379091339-03b21ab4a4f8?w=1000&q=80",
          pricePerPerson: 650,
          minGuests: 100,
          isFeatured: true,
          isAvailable: true,
          isDeleted: false,
          additionalInfo: "Includes uniformed serving staff and chafing dishes.",
          menuItems: [
            { id: crypto.randomUUID(), name: "Mutton Kacchi Biryani", description: "Slow-cooked basmati rice with tender spiced mutton.", category: "Main Course", image: "" },
            { id: crypto.randomUUID(), name: "Chicken Roast", description: "Rich creamy Shahi chicken roast.", category: "Main Course", image: "" },
            { id: crypto.randomUUID(), name: "Borhani", description: "Chilled spiced yogurt drink.", category: "Beverage", image: "" },
            { id: crypto.randomUUID(), name: "Shahi Firni", description: "Traditional cardamom rice pudding with pistachios.", category: "Dessert", image: "" },
          ],
        },
        {
          title: "Classic Corporate Buffet",
          description:
            "Balanced mid-day buffet tailored for conferences, workshops, and executive team lunches.",
          categoryName: "Corporate Catering",
          managerId: manager1Id,
          managerName: "Rafiq Hasan",
          businessName: "Royal Feast Catering",
          image:
            "https://images.unsplash.com/photo-1555939594-58d7cb561ad1?w=1000&q=80",
          pricePerPerson: 450,
          minGuests: 30,
          isFeatured: true,
          isAvailable: true,
          isDeleted: false,
          additionalInfo: "On-time setup 45 minutes prior to lunch break.",
          menuItems: [
            { id: crypto.randomUUID(), name: "Egg Fried Rice", description: "Light wok-tossed jasmine rice with vegetables.", category: "Main Course", image: "" },
            { id: crypto.randomUUID(), name: "Thai Fried Chicken", description: "Crispy golden seasoned chicken pieces.", category: "Appetizer", image: "" },
            { id: crypto.randomUUID(), name: "Beef Chili Onion", description: "Savory stir-fried beef strips with bell peppers.", category: "Main Course", image: "" },
            { id: crypto.randomUUID(), name: "Fresh Fruit Salad", description: "Seasonal chilled mixed fruits.", category: "Dessert", image: "" },
          ],
        },
        {
          title: "Joyful Birthday Party Pack",
          description:
            "Fun and budget-friendly birthday catering perfect for kids and adults alike.",
          categoryName: "Birthday Party Catering",
          managerId: manager2Id,
          managerName: "Nusrat Jahan",
          businessName: "Spice & Saffron Kitchen",
          image:
            "https://images.unsplash.com/photo-1464349095431-e9a21285b5f3?w=1000&q=80",
          pricePerPerson: 480,
          minGuests: 40,
          isFeatured: true,
          isAvailable: true,
          isDeleted: false,
          additionalInfo: "Disposables and napkin set included.",
          menuItems: [
            { id: crypto.randomUUID(), name: "Chicken Morog Polao", description: "Aromatic ghee polao with spiced chicken.", category: "Main Course", image: "" },
            { id: crypto.randomUUID(), name: "Mini Chicken Sliders", description: "Soft buns with grilled patty and cheese.", category: "Appetizer", image: "" },
            { id: crypto.randomUUID(), name: "Chocolate Brownie", description: "Fudgy warm walnut chocolate square.", category: "Dessert", image: "" },
            { id: crypto.randomUUID(), name: "Mint Lemonade", description: "Refreshing house-made cooler.", category: "Beverage", image: "" },
          ],
        },
        {
          title: "Rooftop BBQ Grill Experience",
          description:
            "Live charcoal grill platter curated for rooftop parties, winter nights, and outdoor events.",
          categoryName: "Outdoor Event Catering",
          managerId: manager2Id,
          managerName: "Nusrat Jahan",
          businessName: "Spice & Saffron Kitchen",
          image:
            "https://images.unsplash.com/photo-1529193591184-b1d58069ecdd?w=1000&q=80",
          pricePerPerson: 520,
          minGuests: 35,
          isFeatured: true,
          isAvailable: true,
          isDeleted: false,
          additionalInfo: "Requires open space for charcoal grill setup.",
          menuItems: [
            { id: crypto.randomUUID(), name: "Smoky Chicken Tandoori", description: "Quarter chicken marinated overnight in spices.", category: "Main Course", image: "" },
            { id: crypto.randomUUID(), name: "Beef Sheek Kebab", description: "Char-grilled spiced minced beef skewers.", category: "Main Course", image: "" },
            { id: crypto.randomUUID(), name: "Butter Naan", description: "Soft oven-baked flatbread brushed with butter.", category: "Main Course", image: "" },
            { id: crypto.randomUUID(), name: "Mango Lassi", description: "Creamy sweet yogurt mango drink.", category: "Beverage", image: "" },
          ],
        },
        {
          title: "Traditional Family Dinner",
          description:
            "Warm homestyle Bengali dinner ideal for anniversaries, Akika, and family reunions.",
          categoryName: "Family Gathering Catering",
          managerId: manager1Id,
          managerName: "Rafiq Hasan",
          businessName: "Royal Feast Catering",
          image:
            "https://images.unsplash.com/photo-1546069901-ba9599a7e63c?w=1000&q=80",
          pricePerPerson: 420,
          minGuests: 25,
          isFeatured: true,
          isAvailable: true,
          isDeleted: false,
          additionalInfo: "Flexible delivery across Dhaka metro.",
          menuItems: [
            { id: crypto.randomUUID(), name: "Plain Polao", description: "Fragrant Chinigura rice cooked with ghee.", category: "Main Course", image: "" },
            { id: crypto.randomUUID(), name: "Beef Rezala", description: "Creamy mild yogurt-based beef curry.", category: "Main Course", image: "" },
            { id: crypto.randomUUID(), name: "Jali Kebab", description: "Crispy golden minced cutlet.", category: "Appetizer", image: "" },
            { id: crypto.randomUUID(), name: "Mishti Doi", description: "Classic caramelized sweet yogurt.", category: "Dessert", image: "" },
          ],
        },
        {
          title: "Executive Seminar Snack Box",
          description:
            "Compact premium snack box for corporate trainings, AGMs, and quick briefings.",
          categoryName: "Corporate Catering",
          managerId: manager2Id,
          managerName: "Nusrat Jahan",
          businessName: "Spice & Saffron Kitchen",
          image:
            "https://images.unsplash.com/photo-1509440159596-0249088772ff?w=1000&q=80",
          pricePerPerson: 260,
          minGuests: 20,
          isFeatured: true,
          isAvailable: true,
          isDeleted: false,
          additionalInfo: "Packed individually in eco-friendly kraft boxes.",
          menuItems: [
            { id: crypto.randomUUID(), name: "Club Sandwich", description: "Triple-decker chicken and egg sandwich.", category: "Appetizer", image: "" },
            { id: crypto.randomUUID(), name: "Chicken Puff Pastry", description: "Flaky baked savory pastry.", category: "Appetizer", image: "" },
            { id: crypto.randomUUID(), name: "Mini Cupcake", description: "Vanilla buttercream cupcake.", category: "Dessert", image: "" },
            { id: crypto.randomUUID(), name: "Juice Box", description: "Chilled 250ml fruit nectar.", category: "Beverage", image: "" },
          ],
        },
      ];

      await db.collection("packages").insertMany(
        packages.map((p) => ({
          ...p,
          categoryId: categoryMap.get(p.categoryName)!,
          createdAt: new Date(),
          updatedAt: new Date(),
        }))
      );
      console.log(`Inserted ${packages.length} catering packages.`);
    }

    // 4. Seed Sample Reviews (only if empty)
    const reviewCount = await db.collection("reviews").countDocuments({});
    if (reviewCount === 0) {
      await db.collection("reviews").insertMany([
        {
          packageTitle: "Royal Kacchi Wedding Feast",
          customerId,
          customerName: "Tanvir Ahmed",
          customerImage: "",
          rating: 5,
          comment:
            "The kacchi biryani and borhani were extraordinary. Service started right on time and paying after the event gave us complete peace of mind!",
          createdAt: new Date(),
        },
        {
          packageTitle: "Classic Corporate Buffet",
          customerId,
          customerName: "Farhana Islam",
          customerImage: "",
          rating: 5,
          comment:
            "Booked for our 60-person annual conference. Transparent pricing and zero hidden charges.",
          createdAt: new Date(),
        },
        {
          packageTitle: "Rooftop BBQ Grill Experience",
          customerId,
          customerName: "Sajid Rahman",
          customerImage: "",
          rating: 4,
          comment:
            "Live charcoal grill was a huge hit at our winter rooftop get-together. Highly recommended!",
          createdAt: new Date(),
        },
      ]);
      console.log("Inserted 3 sample reviews.");
    }

    console.log("CaterPro seed completed successfully!");
    console.log("Demo Credentials:");
    console.log("  Admin:    admin@caterpro.com / Admin@1234");
    console.log("  Manager:  royal@caterpro.com / Manager@1234");
    console.log("  Manager:  spice@caterpro.com / Manager@1234");
    console.log("  Customer: customer@caterpro.com / Customer@1234");
    process.exit(0);
  } catch (error) {
    console.error("Seed error:", error);
    process.exit(1);
  }
}

seed();