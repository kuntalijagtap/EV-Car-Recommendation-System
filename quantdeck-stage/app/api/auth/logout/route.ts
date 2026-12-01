import { expiredSessionCookie, removeRequestSession, requestIsSameOrigin } from "@/lib/server-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!requestIsSameOrigin(request)) return Response.json({ error: "Cross-origin request denied." }, { status: 403 });
  try { await removeRequestSession(request); }
  catch (cause) { console.error("MongoDB sign-out failed", cause); }
  return Response.json({ ok: true }, { headers: { "Set-Cookie": expiredSessionCookie(), "Cache-Control": "no-store" } });
}
