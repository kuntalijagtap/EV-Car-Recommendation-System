import { getRequestUser } from "@/lib/server-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!process.env.MONGODB_URI?.trim()) return Response.json({ configured: false, authenticated: false }, { headers: { "Cache-Control": "no-store" } });
  try {
    const user = await getRequestUser(request);
    return Response.json({ configured: true, authenticated: Boolean(user), user }, { headers: { "Cache-Control": "no-store" } });
  } catch (cause) {
    console.error("MongoDB session check failed", cause);
    return Response.json({ configured: true, authenticated: false, error: "Could not connect to MongoDB." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
