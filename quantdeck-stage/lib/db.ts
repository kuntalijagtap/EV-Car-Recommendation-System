/**
 * Persistence: Dexie/IndexedDB behind a StorageAdapter interface so a remote
 * sync backend (e.g. MongoDB) can slot in later without touching callers.
 */

import Dexie, { type EntityTable } from "dexie";
import type { BacktestResult, ChargeRow, ParamSpec, RunConfig } from "./worker-protocol";
import type { StrategySpecification, VerificationReport } from "./strategy-verification";

export interface AiStrategyApproval {
  codeFingerprint: string;
  specification: StrategySpecification;
  report: VerificationReport;
  approvedAt: number;
}

export interface CandleCacheEntry {
  key: string; // `${symbol}|${interval}`
  source?: "yahoo" | "twelvedata";
  sourceName?: string;
  duplicates?: number;
  symbol: string;
  interval: string;
  from: number; // unix s of first candle
  to: number; // unix s of last candle
  fetchedAt: number;
  timestamps: number[];
  open: number[];
  high: number[];
  low: number[];
  close: number[];
  volume: number[];
}

export interface StoredResult {
  metrics: BacktestResult["metrics"];
  trades: BacktestResult["trades"];
  monthly: BacktestResult["monthly"];
  warnings: string[];
  elapsedMs: number;
  ranAt: number;
  symbol: string;
  interval: string;
}

export interface StrategyRecord {
  id: string;
  name: string;
  code: string;
  /** Present only for AI-generated strategies that were reviewed and approved. */
  aiApproval?: AiStrategyApproval;
  paramOverrides: Record<string, number | string | boolean>;
  paramSpecs: ParamSpec[];
  runConfig: RunConfig;
  dataConfig: {
    symbol: string;
    interval: string;
    rangeDays: number;
    /** "lookback" uses rangeDays back from today; "custom" uses fromDate/toDate. */
    dateMode?: "lookback" | "custom";
    fromDate?: string; // YYYY-MM-DD
    toDate?: string; // YYYY-MM-DD
  };
  lastResult: StoredResult | null;
  createdAt: number;
  updatedAt: number;
}

export interface ChargesProfileRecord {
  id: string;
  name: string;
  builtin: boolean;
  rows: ChargeRow[];
}

export interface RunHistoryRecord {
  id: string;
  strategyId: string;
  strategyName: string;
  symbol: string;
  interval: string;
  ranAt: number;
  metrics: BacktestResult["metrics"];
  equity: number[];
}

export interface AiSettingsRecord {
  id: "singleton";
  provider: "groq";
  model: string;
  inputUsdPerMillion: number;
  outputUsdPerMillion: number;
  updatedAt: number;
}

export interface AiChatRecord {
  id: string;
  strategyId: string;
  role: "user" | "assistant";
  content: string;
  createdAt: number;
}

export interface StorageAdapter {
  getCandles(key: string): Promise<CandleCacheEntry | undefined>;
  putCandles(entry: CandleCacheEntry): Promise<void>;
  deleteCandles(key: string): Promise<void>;
  listStrategies(): Promise<StrategyRecord[]>;
  getStrategy(id: string): Promise<StrategyRecord | undefined>;
  putStrategy(s: StrategyRecord): Promise<void>;
  deleteStrategy(id: string): Promise<void>;
  listChargesProfiles(): Promise<ChargesProfileRecord[]>;
  putChargesProfile(p: ChargesProfileRecord): Promise<void>;
  deleteChargesProfile(id: string): Promise<void>;
  listRunHistory(strategyId?: string): Promise<RunHistoryRecord[]>;
  putRunHistory(record: RunHistoryRecord): Promise<void>;
  getAiSettings(): Promise<AiSettingsRecord | undefined>;
  putAiSettings(record: AiSettingsRecord): Promise<void>;
  listAiChat(strategyId: string): Promise<AiChatRecord[]>;
  putAiChat(record: AiChatRecord): Promise<void>;
  clearAiChat(strategyId: string): Promise<void>;
}

class QuantDeckDB extends Dexie {
  candles!: EntityTable<CandleCacheEntry, "key">;
  strategies!: EntityTable<StrategyRecord, "id">;
  chargesProfiles!: EntityTable<ChargesProfileRecord, "id">;
  runHistory!: EntityTable<RunHistoryRecord, "id">;
  aiSettings!: EntityTable<AiSettingsRecord, "id">;
  aiChats!: EntityTable<AiChatRecord, "id">;

  constructor() {
    super("quantdeck");
    this.version(1).stores({
      candles: "key, symbol, interval",
      strategies: "id, name, updatedAt",
      chargesProfiles: "id, name",
    });
    this.version(2).stores({
      candles: "key, symbol, interval",
      strategies: "id, name, updatedAt",
      chargesProfiles: "id, name",
      runHistory: "id, strategyId, ranAt",
    });
    // v3 adds source metadata to candle records; existing Yahoo cache survives.
    this.version(3).stores({
      candles: "key, symbol, interval",
      strategies: "id, name, updatedAt",
      chargesProfiles: "id, name",
      runHistory: "id, strategyId, ranAt",
    });
    this.version(4).stores({
      candles: "key, symbol, interval",
      strategies: "id, name, updatedAt",
      chargesProfiles: "id, name",
      runHistory: "id, strategyId, ranAt",
      aiSettings: "id",
      aiChats: "id, strategyId, createdAt",
    });
    this.version(5).stores({
      candles: "key, symbol, interval",
      strategies: "id, name, updatedAt",
      chargesProfiles: "id, name",
      runHistory: "id, strategyId, ranAt",
      aiSettings: "id",
      aiChats: "id, strategyId, createdAt",
    }).upgrade((transaction) => transaction.table("aiSettings").toCollection().modify((record) => {
      // Keys from older browser-only Copilot builds must not remain in IndexedDB.
      Reflect.deleteProperty(record, "apiKey");
      Reflect.deleteProperty(record, "workspaceId");
    }));
    this.version(6).stores({
      candles: "key, symbol, interval",
      strategies: "id, name, updatedAt",
      chargesProfiles: "id, name",
      runHistory: "id, strategyId, ranAt",
      aiSettings: "id",
      aiChats: "id, strategyId, createdAt",
    }).upgrade((transaction) => transaction.table("aiSettings").toCollection().modify((record) => {
      record.provider = "gemini";
      record.model = "gemini-2.5-flash";
      record.inputUsdPerMillion = 0;
      record.outputUsdPerMillion = 0;
    }));
    this.version(7).stores({
      candles: "key, symbol, interval",
      strategies: "id, name, updatedAt",
      chargesProfiles: "id, name",
      runHistory: "id, strategyId, ranAt",
      aiSettings: "id",
      aiChats: "id, strategyId, createdAt",
    }).upgrade((transaction) => transaction.table("aiSettings").toCollection().modify((record) => {
      record.provider = "gemini";
      record.model = "gemini-2.5-flash";
      record.inputUsdPerMillion = 0;
      record.outputUsdPerMillion = 0;
    }));
    this.version(8).stores({
      candles: "key, symbol, interval",
      strategies: "id, name, updatedAt",
      chargesProfiles: "id, name",
      runHistory: "id, strategyId, ranAt",
      aiSettings: "id",
      aiChats: "id, strategyId, createdAt",
    }).upgrade((transaction) => transaction.table("aiSettings").toCollection().modify((record) => {
      record.provider = "gemini";
      record.model = "gemini-2.5-flash";
      record.inputUsdPerMillion = 0;
      record.outputUsdPerMillion = 0;
    }));
    this.version(9).stores({
      candles: "key, symbol, interval",
      strategies: "id, name, updatedAt",
      chargesProfiles: "id, name",
      runHistory: "id, strategyId, ranAt",
      aiSettings: "id",
      aiChats: "id, strategyId, createdAt",
    }).upgrade((transaction) => transaction.table("aiSettings").toCollection().modify((record) => {
      record.provider = "groq";
      record.model = "llama-3.3-70b-versatile";
      record.inputUsdPerMillion = 0;
      record.outputUsdPerMillion = 0;
    }));
    this.version(10).stores({
      candles: "key, symbol, interval",
      strategies: "id, name, updatedAt",
      chargesProfiles: "id, name",
      runHistory: "id, strategyId, ranAt",
      aiSettings: "id",
      aiChats: "id, strategyId, createdAt",
    }).upgrade((transaction) => transaction.table("aiSettings").toCollection().modify((record) => {
      record.provider = "groq";
      record.model = "openai/gpt-oss-20b";
      record.inputUsdPerMillion = 0;
      record.outputUsdPerMillion = 0;
    }));
  }
}

const storageDb = new QuantDeckDB();

class DexieAdapter implements StorageAdapter {
  private db = storageDb;

  getCandles(key: string) {
    return this.db.candles.get(key);
  }
  async putCandles(entry: CandleCacheEntry) {
    await this.db.candles.put(entry);
  }
  async deleteCandles(key: string) {
    await this.db.candles.delete(key);
  }
  listStrategies() {
    return this.db.strategies.orderBy("updatedAt").reverse().toArray();
  }
  getStrategy(id: string) {
    return this.db.strategies.get(id);
  }
  async putStrategy(s: StrategyRecord) {
    await this.db.strategies.put(s);
    await mirrorMongoRecord("strategies", s);
  }
  async deleteStrategy(id: string) {
    await this.db.strategies.delete(id);
    await mirrorMongoDelete("strategies", id);
  }
  listChargesProfiles() {
    return this.db.chargesProfiles.toArray();
  }
  async putChargesProfile(p: ChargesProfileRecord) {
    await this.db.chargesProfiles.put(p);
    await mirrorMongoRecord("chargesProfiles", p);
  }
  async deleteChargesProfile(id: string) {
    await this.db.chargesProfiles.delete(id);
    await mirrorMongoDelete("chargesProfiles", id);
  }
  async listRunHistory(strategyId?: string) {
    const rows = strategyId
      ? await this.db.runHistory.where("strategyId").equals(strategyId).toArray()
      : await this.db.runHistory.toArray();
    return rows.sort((a, b) => b.ranAt - a.ranAt);
  }
  async putRunHistory(record: RunHistoryRecord) {
    await this.db.runHistory.put(record);
    await mirrorMongoRecord("runHistory", record);
  }
  getAiSettings() { return this.db.aiSettings.get("singleton"); }
  async putAiSettings(record: AiSettingsRecord) { await this.db.aiSettings.put(record); await mirrorMongoRecord("aiSettings", record); }
  async listAiChat(strategyId: string) {
    return this.db.aiChats.where("strategyId").equals(strategyId).sortBy("createdAt");
  }
  async putAiChat(record: AiChatRecord) { await this.db.aiChats.put(record); await mirrorMongoRecord("aiChats", record); }
  async clearAiChat(strategyId: string) {
    await this.db.aiChats.where("strategyId").equals(strategyId).delete();
    await mirrorMongoClearChat(strategyId);
  }
}

export const storage: StorageAdapter = new DexieAdapter();

type MongoRecordType = "strategies" | "chargesProfiles" | "runHistory" | "aiSettings" | "aiChats";
type MongoRecord = { id: string; [key: string]: unknown };
let mongoSyncEnabled = false;
const MONGO_OWNER_KEY = "quantdeck.mongo.owner";

async function mirrorMongoRecord<T extends { id: string }>(type: MongoRecordType, record: T) {
  if (!mongoSyncEnabled || typeof window === "undefined") return;
  try {
    const response = await fetch("/api/storage", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type, record }) });
    if (!response.ok) {
      const message = (await response.json().catch(() => null))?.error ?? response.statusText;
      console.error(`MongoDB sync failed (${type}):`, message);
      window.dispatchEvent(new CustomEvent("qd:mongo-sync-error", { detail: String(message) }));
    }
  } catch (cause) {
    console.error(`MongoDB sync failed (${type})`, cause);
    window.dispatchEvent(new CustomEvent("qd:mongo-sync-error", { detail: "Could not reach MongoDB. Your local save is intact." }));
  }
}

async function mirrorMongoDelete(type: MongoRecordType, id: string) {
  if (!mongoSyncEnabled || typeof window === "undefined") return;
  try {
    const response = await fetch(`/api/storage?type=${encodeURIComponent(type)}&id=${encodeURIComponent(id)}`, { method: "DELETE" });
    if (!response.ok) {
      const message = (await response.json().catch(() => null))?.error ?? response.statusText;
      console.error(`MongoDB delete sync failed (${type}):`, message);
      window.dispatchEvent(new CustomEvent("qd:mongo-sync-error", { detail: String(message) }));
    }
  } catch (cause) {
    console.error(`MongoDB delete sync failed (${type})`, cause);
    window.dispatchEvent(new CustomEvent("qd:mongo-sync-error", { detail: "Could not reach MongoDB. Your local save is intact." }));
  }
}

async function mirrorMongoClearChat(strategyId: string) {
  if (!mongoSyncEnabled || typeof window === "undefined") return;
  try {
    const response = await fetch(`/api/storage?type=aiChats&strategyId=${encodeURIComponent(strategyId)}`, { method: "DELETE" });
    if (!response.ok) {
      const message = (await response.json().catch(() => null))?.error ?? response.statusText;
      console.error("MongoDB chat clear sync failed:", message);
      window.dispatchEvent(new CustomEvent("qd:mongo-sync-error", { detail: String(message) }));
    }
  } catch (cause) {
    console.error("MongoDB chat clear sync failed", cause);
    window.dispatchEvent(new CustomEvent("qd:mongo-sync-error", { detail: "Could not reach MongoDB. Your local save is intact." }));
  }
}

/** Merge this account's cloud records into the local cache, or migrate the existing local records on first sign-in. */
export async function syncMongoStorage(userId: string): Promise<void> {
  const response = await fetch("/api/storage", { cache: "no-store" });
  if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? "Could not load MongoDB records.");
  const payload = await response.json() as { userId: string; records: Record<MongoRecordType, MongoRecord[]> };
  if (payload.userId !== userId) throw new Error("The signed-in MongoDB account changed. Refresh and sign in again.");

  const tables = {
    strategies: storageDb.strategies,
    chargesProfiles: storageDb.chargesProfiles,
    runHistory: storageDb.runHistory,
    aiSettings: storageDb.aiSettings,
    aiChats: storageDb.aiChats,
  };
  const localOwner = localStorage.getItem(MONGO_OWNER_KEY);
  const ownerChanged = Boolean(localOwner && localOwner !== userId);
  const remoteRows = payload.records ?? {} as Record<MongoRecordType, MongoRecord[]>;
  const hasRemote = Object.values(remoteRows).some((rows) => rows?.length);

  // Enable mirroring during migration so local-first records are uploaded too.
  mongoSyncEnabled = true;

  if (ownerChanged || (!localOwner && hasRemote)) {
    await Promise.all(Object.values(tables).map((table) => table.clear()));
  }

  for (const type of Object.keys(tables) as MongoRecordType[]) {
    const table = tables[type] as unknown as EntityTable<MongoRecord, "id">;
    const remote = remoteRows[type] ?? [];
    const local = await table.toArray();
    const merged = new Map(remote.map((record) => [record.id, record]));
    if (!ownerChanged && !(!localOwner && hasRemote)) {
      for (const record of local) {
        const cloudRecord = merged.get(record.id);
        const localTime = Number(record.updatedAt ?? record.ranAt ?? record.createdAt ?? 0);
        const cloudTime = Number(cloudRecord?.updatedAt ?? cloudRecord?.ranAt ?? cloudRecord?.createdAt ?? 0);
        if (!cloudRecord || localTime >= cloudTime) merged.set(record.id, record);
      }
    }
    const rows = [...merged.values()];
    for (const record of rows) {
      const cloudRecord = remote.find((item) => item.id === record.id);
      if (!cloudRecord || JSON.stringify(record) !== JSON.stringify(cloudRecord)) await mirrorMongoRecord(type, record);
    }
    await table.clear();
    if (rows.length) await table.bulkPut(rows);
  }
  localStorage.setItem(MONGO_OWNER_KEY, userId);
  mongoSyncEnabled = true;
}

export function pauseMongoStorageSync() { mongoSyncEnabled = false; }
