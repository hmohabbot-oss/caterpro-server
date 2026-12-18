import { MongoClient, Db } from "mongodb";
import { env } from "./env.js";

export const mongoClient = new MongoClient(env.mongodbUri);

let dbInstance: Db | null = null;
let connectionPromise: Promise<Db> | null = null;

export async function connectDB(): Promise<Db> {
  if (dbInstance) {
    return dbInstance;
  }

  if (!connectionPromise) {
    connectionPromise = (async () => {
      try {
        await mongoClient.connect();
        dbInstance = mongoClient.db(env.dbName);
        console.log(`Connected to MongoDB database: ${env.dbName}`);
        return dbInstance;
      } catch (error) {
        connectionPromise = null;
        console.error("MongoDB connection failed:", error);
        throw error;
      }
    })();
  }

  return connectionPromise;
}

export function getDB(): Db {
  if (!dbInstance) {
    throw new Error("MongoDB is not connected. Await connectDB() before accessing the database.");
  }
  return dbInstance;
}
