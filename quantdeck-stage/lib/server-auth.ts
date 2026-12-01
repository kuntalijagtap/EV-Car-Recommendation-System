import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { ObjectId } from "mongodb";
import { getMongoDb } from "./mongodb";

const scrypt = promisify(scryptCallback);
const COOKIE = "qd_session";
const SESSION_DAYS = 30;

export type QuantDeckUser = { id: string; email: string };

export function requestIsSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try { return new URL(origin).origin === new URL(request.url).origin; } catch { return false; }
}

function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("cookie") ?? "";
  for (const part of header.split(";")) {
    const [key, ...value] = part.trim().split("=");
    if (key === name) return value.join("=") || null;
  }
  return null;
}

function hashToken(token: string) { return createHash("sha256").update(token).digest("hex"); }

export async function getRequestUser(request: Request): Promise<QuantDeckUser | null> {
  const token = readCookie(request, COOKIE);
  if (!token) return null;
  const db = await getMongoDb();
  const session = await db.collection("sessions").findOne<{ userId: ObjectId; expiresAt: Date }>({ tokenHash: hashToken(token) });
  if (!session || session.expiresAt.getTime() <= Date.now()) return null;
  const user = await db.collection("users").findOne<{ _id: ObjectId; email: string }>({ _id: session.userId }, { projection: { email: 1 } });
  return user ? { id: user._id.toHexString(), email: user.email } : null;
}

export async function createSession(userId: ObjectId): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  const db = await getMongoDb();
  await db.collection("sessions").insertOne({ tokenHash: hashToken(token), userId, expiresAt, createdAt: new Date() });
  return token;
}

export function sessionCookie(token: string): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 24 * 60 * 60}${secure}`;
}

export function expiredSessionCookie(): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure}`;
}

export async function removeRequestSession(request: Request): Promise<void> {
  const token = readCookie(request, COOKIE);
  if (!token) return;
  const db = await getMongoDb();
  await db.collection("sessions").deleteOne({ tokenHash: hashToken(token) });
}

export async function hashPassword(password: string): Promise<{ salt: string; hash: string }> {
  const salt = randomBytes(16);
  const derived = await scrypt(password, salt, 64) as Buffer;
  return { salt: salt.toString("hex"), hash: derived.toString("hex") };
}

export async function passwordMatches(password: string, saltHex: string, hashHex: string): Promise<boolean> {
  const expected = Buffer.from(hashHex, "hex");
  const actual = await scrypt(password, Buffer.from(saltHex, "hex"), expected.length) as Buffer;
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export function limitedByIp(request: Request, bucket: Map<string, number[]>, max = 8): boolean {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
    || request.headers.get("x-real-ip") || "local";
  const now = Date.now();
  const recent = (bucket.get(ip) ?? []).filter((time) => now - time < 15 * 60_000);
  if (recent.length >= max) { bucket.set(ip, recent); return false; }
  recent.push(now);
  bucket.set(ip, recent);
  return true;
}
