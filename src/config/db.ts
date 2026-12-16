import { MongoClient, Db } from "mongodb";
import { env } from "./env.js";

export const mongoClient = new MongoClient(env.mongodbUri);

let dbInstance: Db | null = null;

export async function connectDB(): Promise<Db> {
  if (!dbInstance) {
    await mongoClient.connect();
    dbInstance = mongoClient.db(env.dbName);
    console.log(`Connected to MongoDB database: ${env.dbName}`);
  }
  return dbInstance;
}

export function getDB(): Db {
  if (!dbInstance) {
    return mongoClient.db(env.dbName);
  }
  return dbInstance;
}