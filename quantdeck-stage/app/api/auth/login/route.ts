import { createSession, limitedByIp, passwordMatches, requestIsSameOrigin, sessionCookie } from "@/lib/server-auth";
import { getMongoDb } from "@/lib/mongodb";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const attempts = new Map<string, number[]>();

export async function POST(request: Request) {
  if (!requestIsSameOrigin(request)) return Response.json({ error: "Cross-origin request denied." }, { status: 403 });
  if (!limitedByIp(request, attempts, 8)) return Response.json({ error: "Too many sign-in attempts. Try again in 15 minutes." }, { status: 429 });
  try {
    const body: unknown = await request.json();
    if (!body || typeof body !== "object") return Response.json({ error: "Invalid request." }, { status: 400 });
    const { email, password } = body as { email?: unknown; password?: unknown };
    if (typeof email !== "string" || typeof password !== "string") return Response.json({ error: "Enter an email and password." }, { status: 400 });
    const normalizedEmail = email.trim().toLowerCase();
    const db = await getMongoDb();
    const user = await db.collection("users").findOne<{ _id: import("mongodb").ObjectId; email: string; salt: string; hash: string }>({ email: normalizedEmail });
    if (!user || !(await passwordMatches(password, user.salt, user.hash))) return Response.json({ error: "Email or password is incorrect." }, { status: 401 });
    const token = await createSession(user._id);
    return Response.json({ user: { id: user._id.toHexString(), email: user.email } }, { headers: { "Set-Cookie": sessionCookie(token), "Cache-Control": "no-store" } });
  } catch (cause) {
    console.error("MongoDB sign-in failed", cause);
    return Response.json({ error: process.env.MONGODB_URI ? "Could not sign in. Check the MongoDB connection." : "Set MONGODB_URI in .env.local first." }, { status: 503 });
  }
}
