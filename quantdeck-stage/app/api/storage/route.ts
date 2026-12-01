import { ObjectId } from "mongodb";
import { getMongoDb } from "@/lib/mongodb";
import { getRequestUser, requestIsSameOrigin } from "@/lib/server-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TYPES = new Set(["strategies", "chargesProfiles", "runHistory", "aiSettings", "aiChats"]);
type RecordDoc = { userId: ObjectId; type: string; id: string; data: Record<string, unknown> };

export async function GET(request: Request) {
  try {
    const user = await getRequestUser(request);
    if (!user) return Response.json({ error: "Sign in to use MongoDB sync." }, { status: 401 });
    const db = await getMongoDb();
    const documents = await db.collection<RecordDoc>("records").find({ userId: new ObjectId(user.id) }).toArray();
    const records: Record<string, Record<string, unknown>[]> = {};
    for (const type of TYPES) records[type] = documents.filter((doc) => doc.type === type).map((doc) => doc.data);
    return Response.json({ userId: user.id, records }, { headers: { "Cache-Control": "no-store" } });
  } catch (cause) {
    console.error("MongoDB records read failed", cause);
    return Response.json({ error: "Could not read saved data from MongoDB." }, { status: 503 });
  }
}

export async function POST(request: Request) {
  if (!requestIsSameOrigin(request)) return Response.json({ error: "Cross-origin request denied." }, { status: 403 });
  try {
    const user = await getRequestUser(request);
    if (!user) return Response.json({ error: "Sign in to sync data." }, { status: 401 });
    const raw = await request.text();
    if (raw.length > 1_000_000) return Response.json({ error: "This saved item is too large." }, { status: 413 });
    const body: unknown = JSON.parse(raw);
    if (!body || typeof body !== "object") return Response.json({ error: "Invalid request." }, { status: 400 });
    const { type, record } = body as { type?: unknown; record?: unknown };
    if (typeof type !== "string" || !TYPES.has(type) || !record || typeof record !== "object" || Array.isArray(record)) return Response.json({ error: "Invalid saved record." }, { status: 400 });
    const data = record as Record<string, unknown>;
    if (typeof data.id !== "string" || data.id.length < 1 || data.id.length > 160) return Response.json({ error: "Saved record needs a valid ID." }, { status: 400 });
    const db = await getMongoDb();
    await db.collection<RecordDoc>("records").replaceOne(
      { userId: new ObjectId(user.id), type, id: data.id },
      { userId: new ObjectId(user.id), type, id: data.id, data },
      { upsert: true },
    );
    return Response.json({ ok: true });
  } catch (cause) {
    console.error("MongoDB record save failed", cause);
    return Response.json({ error: "Could not save this item to MongoDB." }, { status: 503 });
  }
}

export async function DELETE(request: Request) {
  if (!requestIsSameOrigin(request)) return Response.json({ error: "Cross-origin request denied." }, { status: 403 });
  try {
    const user = await getRequestUser(request);
    if (!user) return Response.json({ error: "Sign in to sync data." }, { status: 401 });
    const { searchParams } = new URL(request.url);
    const type = searchParams.get("type") ?? "";
    if (!TYPES.has(type)) return Response.json({ error: "Invalid record type." }, { status: 400 });
    const db = await getMongoDb();
    const query: Record<string, unknown> = { userId: new ObjectId(user.id), type };
    if (type === "aiChats" && searchParams.has("strategyId")) query["data.strategyId"] = searchParams.get("strategyId");
    else {
      const id = searchParams.get("id");
      if (!id) return Response.json({ error: "Missing record ID." }, { status: 400 });
      query.id = id;
    }
    await db.collection("records").deleteMany(query);
    return Response.json({ ok: true });
  } catch (cause) {
    console.error("MongoDB record delete failed", cause);
    return Response.json({ error: "Could not delete saved data from MongoDB." }, { status: 503 });
  }
}
