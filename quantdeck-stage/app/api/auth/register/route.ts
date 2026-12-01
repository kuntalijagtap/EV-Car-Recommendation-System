import { ObjectId } from "mongodb";
import { createSession, hashPassword, limitedByIp, requestIsSameOrigin, sessionCookie } from "@/lib/server-auth";
import { getMongoDb } from "@/lib/mongodb";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const attempts = new Map<string, number[]>();

export async function POST(request: Request) {
  if (!requestIsSameOrigin(request)) return Response.json({ error: "Cross-origin request denied." }, { status: 403 });
  if (!limitedByIp(request, attempts, 5)) return Response.json({ error: "Too many account attempts. Try again in 15 minutes." }, { status: 429 });
  try {
    const body: unknown = await request.json();
    if (!body || typeof body !== "object") return Response.json({ error: "Invalid request." }, { status: 400 });
    const { email, password } = body as { email?: unknown; password?: unknown };
    if (typeof email !== "string" || typeof password !== "string") return Response.json({ error: "Enter an email and password." }, { status: 400 });
    const normalizedEmail = email.trim().toLowerCase();
    if (normalizedEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) return Response.json({ error: "Enter a valid email address." }, { status: 400 });
    if (password.length < 10 || password.length > 128) return Response.json({ error: "Use a password between 10 and 128 characters." }, { status: 400 });
    const db = await getMongoDb();
    const credentials = await hashPassword(password);
    const userId = new ObjectId();
    try {
      await db.collection("users").insertOne({ _id: userId, email: normalizedEmail, ...credentials, createdAt: new Date() });
    } catch (cause) {
      if (cause && typeof cause === "object" && "code" in cause && cause.code === 11000) return Response.json({ error: "An account with this email already exists." }, { status: 409 });
      throw cause;
    }
    const token = await createSession(userId);
    return Response.json({ user: { id: userId.toHexString(), email: normalizedEmail } }, { headers: { "Set-Cookie": sessionCookie(token), "Cache-Control": "no-store" } });
  } catch (cause) {
    console.error("MongoDB account registration failed", cause);
    return Response.json({ error: process.env.MONGODB_URI ? "Could not create the account. Check the MongoDB connection." : "Set MONGODB_URI in .env.local first." }, { status: 503 });
  }
}
