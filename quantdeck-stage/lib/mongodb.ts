import { MongoClient, type Db } from "mongodb";

const globalMongo = globalThis as typeof globalThis & {
  quantDeckMongoPromise?: Promise<MongoClient>;
  quantDeckMongoIndexes?: Promise<void>;
};

export async function getMongoDb(): Promise<Db> {
  const uri = process.env.MONGODB_URI?.trim();
  if (!uri) throw new Error("MongoDB is not configured. Set MONGODB_URI in .env.local.");
  if (!globalMongo.quantDeckMongoPromise) {
    globalMongo.quantDeckMongoPromise = new MongoClient(uri, { maxPoolSize: 10 }).connect();
  }
  const client = await globalMongo.quantDeckMongoPromise;
  const db = client.db(process.env.MONGODB_DB?.trim() || "quantdeck");
  if (!globalMongo.quantDeckMongoIndexes) {
    globalMongo.quantDeckMongoIndexes = Promise.all([
      db.collection("users").createIndex({ email: 1 }, { unique: true }),
      db.collection("sessions").createIndex({ tokenHash: 1 }, { unique: true }),
      db.collection("sessions").createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
      db.collection("records").createIndex({ userId: 1, type: 1, id: 1 }, { unique: true }),
    ]).then(() => undefined);
  }
  await globalMongo.quantDeckMongoIndexes;
  return db;
}
