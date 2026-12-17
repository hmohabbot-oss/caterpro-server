import { ObjectId } from "mongodb";

export type UserRole = "customer" | "manager" | "admin";
export type AccountStatus = "active" | "inactive";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  status: AccountStatus;
  image?: string;
}

export type BookingStatus =
  | "pending"
  | "confirmed"
  | "preparation"
  | "in_progress"
  | "completed"
  | "cancelled"
  | "rejected";

export type PaymentStatus =
  | "unpaid"
  | "pending"
  | "paid"
  | "failed"
  | "refunded";

export interface MenuItem {
  id: string;
  name: string;
  description: string;
  category: string;
  image?: string;
}

export interface CateringPackage {
  _id?: ObjectId;
  title: string;
  description: string;
  categoryId: ObjectId;
  categoryName: string;
  managerId: string;
  managerName: string;
  businessName?: string;
  image: string;
  pricePerPerson: number;
  minGuests: number;
  additionalInfo?: string;
  menuItems: MenuItem[];
  isAvailable: boolean;
  isFeatured: boolean;
  createdAt: Date;
  updatedAt: Date;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}