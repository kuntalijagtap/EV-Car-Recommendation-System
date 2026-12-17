import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { EV } from '../models/EV.js';
import { Wishlist } from '../models/Wishlist.js';
import { toCard } from './rangeService.js';

/**
 * Hybrid EV recommender:
 *  1. Content-based  – score each EV against the user's profile and the cars they viewed/saved.
 *  2. Item-to-item   – "similar EVs" by spec distance (price, range, battery, body type, brand).
 *  3. Collaborative  – "people who saved this also saved" via wishlist co-occurrence.
 *  4. Popularity     – cold-start fallback for guests / users with no signals.
 */

const MIN_CO_SAVES = 5;
const lakh = (n) => `₹${(n / 100000).toFixed(1)} lakh`;
const rangeOf = (car) => car.realWorldRangeKm ?? car.claimedRangeKm;
const normalizeType = (value) => (/^(mpv|muv)$/i.test(String(value || '')) ? 'muv' : String(value || '').toLowerCase());
const modelKey = (car) => `${String(car.brand || '').trim().toLowerCase()}|${String(car.name || '').trim().toLowerCase()}`;

// Spec similarity between two cards, 0..1.
export function similarity(candidate, liked) {
  const fields = [];
  if (candidate.bodyType && liked.bodyType) fields.push([normalizeType(candidate.bodyType) === normalizeType(liked.bodyType) ? 1 : 0, 0.15]);
  if (candidate.brand && liked.brand) fields.push([String(candidate.brand).toLowerCase() === String(liked.brand).toLowerCase() ? 1 : 0, 0.1]);
  const numericMatch = (left, right) => (right > 0 ? Math.max(0, 1 - Math.abs(left - right) / Math.max(left, right)) : null);
  if (candidate.priceExShowroom && liked.priceExShowroom) fields.push([numericMatch(candidate.priceExShowroom, liked.priceExShowroom), 0.25]);
  if (rangeOf(candidate) && rangeOf(liked)) fields.push([numericMatch(rangeOf(candidate), rangeOf(liked)), 0.3]);
  if (candidate.batteryKwh && liked.batteryKwh) fields.push([numericMatch(candidate.batteryKwh, liked.batteryKwh), 0.2]);
  const weight = fields.reduce((sum, [, w]) => sum + w, 0);
  return weight ? fields.reduce((sum, [value, w]) => sum + value * w, 0) / weight : 0;
}

export function hasPersonalPreferences(preferences = {}, history = []) {
  return Boolean(history.length || preferences.dailyKm || preferences.maxPriceLakh || preferences.minRangeKm || preferences.bodyType || preferences.minSeats);
}

// Content-based preference score. Each available preference contributes a
// normalized 0–100 match, and missing preferences are omitted from the average.
export function personalizedScore(car, preferences = {}, history = []) {
  const parts = [];
  if (preferences.dailyKm && car.comfort) parts.push([car.comfort.score, 0.3]);
  if (preferences.maxPriceLakh && car.priceExShowroom != null) {
    const budget = preferences.maxPriceLakh * 100000;
    parts.push([Math.max(0, Math.min(100, 100 - Math.max(0, car.priceExShowroom - budget) / budget * 100)), 0.2]);
  }
  if (preferences.minRangeKm && rangeOf(car) != null) parts.push([Math.min(100, rangeOf(car) / preferences.minRangeKm * 100), 0.1]);
  if (preferences.bodyType) parts.push([normalizeType(car.bodyType) === normalizeType(preferences.bodyType) ? 100 : 0, 0.1]);
  if (preferences.minSeats && car.seats != null) parts.push([Math.min(100, car.seats / preferences.minSeats * 100), 0.1]);
  if (history.length) {
    const weight = history.reduce((sum, item) => sum + item.weight, 0);
    if (weight) parts.push([history.reduce((sum, item) => sum + similarity(car, item.car) * item.weight, 0) / weight * 100, 0.2]);
  }
  const totalWeight = parts.reduce((sum, [, weight]) => sum + weight, 0);
  return totalWeight ? parts.reduce((sum, [score, weight]) => sum + score * weight, 0) / totalWeight : 0;
}

/** Saved profile -> preference object understood by personalizedScore. */
export function profilePreferences(profile = {}) {
  return {
    dailyKm: Number(profile.dailyCommuteKm) || null,
    maxPriceLakh: profile.vehicleBudgetLakh ?? null,
    minRangeKm: profile.minimumRangeKm ?? null,
    minSeats: Number(profile.familySize) || null,
    bodyType: profile.preferredBodyType && profile.preferredBodyType !== 'Any' ? profile.preferredBodyType : null,
  };
}

/** Cars the user wishlisted (weight 1.5) or viewed (recency-weighted), as weighted cards. */
export async function loadPreferenceHistory(user) {
  if (!user) return [];
  const viewed = [...(user.profile?.recentVehicleViews || [])].slice(-20).reverse();
  const viewedIds = viewed.map((entry) => String(entry.evId?._id || entry.evId)).filter((id) => mongoose.Types.ObjectId.isValid(id));
  const savedRows = await Wishlist.find({ userId: user._id }).sort({ updatedAt: -1 }).limit(12).select('evId').lean();
  const savedIds = savedRows.map((row) => String(row.evId));
  const orderedIds = [...new Set([...savedIds, ...viewedIds])];
  const historyEvs = orderedIds.length ? await EV.find({ _id: { $in: orderedIds } }).populate('brandId', 'name').lean() : [];
  const byId = new Map(historyEvs.map((ev) => [String(ev._id), ev]));
  const viewedPosition = new Map(viewedIds.map((id, index) => [id, index]));
  const savedSet = new Set(savedIds);
  return orderedIds.map((id) => {
    const ev = byId.get(id);
    if (!ev) return null;
    const recencyWeight = 1 / (1 + (viewedPosition.get(id) ?? viewedIds.length));
    return { id, saved: savedSet.has(id), weight: savedSet.has(id) ? 1.5 : recencyWeight, car: toCard(ev) };
  }).filter(Boolean);
}

// Human-readable "why" for a recommendation, strongest signals first.
function reasonFor(car, preferences, history) {
  const reasons = [];
  if (preferences.maxPriceLakh && car.priceExShowroom && car.priceExShowroom <= preferences.maxPriceLakh * 100000) reasons.push(`Within your ${lakh(preferences.maxPriceLakh * 100000)} budget`);
  if (preferences.dailyKm && car.comfort?.score >= 70) reasons.push(`Comfortable for your ${preferences.dailyKm} km daily drive`);
  if (preferences.bodyType && normalizeType(car.bodyType) === normalizeType(preferences.bodyType)) reasons.push(`${car.bodyType} like you prefer`);
  if (preferences.minSeats && car.seats >= preferences.minSeats) reasons.push(`Seats ${car.seats}`);
  const closest = history.map((item) => ({ item, s: similarity(car, item.car) })).sort((a, b) => b.s - a.s)[0];
  if (closest?.s >= 0.75) reasons.unshift(`Similar to the ${closest.item.car.name} you ${closest.item.saved ? 'saved' : 'viewed'}`);
  return reasons.slice(0, 2).join(' · ') || 'Popular with EVora users';
}

// Keep the best-scoring variant of each model so results show variety.
function onePerModel(cards, limit, exclude = new Set()) {
  const seen = new Set(exclude);
  return cards.filter((card) => { const key = modelKey(card); if (seen.has(key)) return false; seen.add(key); return true; }).slice(0, limit);
}

export async function recommendForUser(user, limit = 6) {
  const preferences = profilePreferences(user?.profile);
  const history = await loadPreferenceHistory(user);
  const evs = await EV.find({}).populate('brandId', 'name').lean();
  const cards = evs.map((ev) => ({ ...toCard(ev, preferences.dailyKm), views: ev.viewCount || 0 }));
  const owned = new Set(history.map((item) => modelKey(item.car)));

  // ponytail: scores the whole catalog in memory (fine for a few hundred EVs); prefilter in Mongo if it grows to thousands.
  if (!user || !hasPersonalPreferences(preferences, history)) {
    const popular = cards.sort((a, b) => (b.rating || 0) - (a.rating || 0) || b.views - a.views);
    return { strategy: 'popular', items: onePerModel(popular, limit).map((card) => ({ ...card, reason: 'Top rated on EVora' })) };
  }
  const scored = cards
    .map((card) => ({ ...card, score: Math.round(personalizedScore(card, preferences, history)) }))
    .sort((a, b) => b.score - a.score || (a.priceExShowroom || 0) - (b.priceExShowroom || 0));
  return {
    strategy: history.length ? 'hybrid' : 'profile',
    items: onePerModel(scored, limit, owned).map((card) => ({ ...card, reason: reasonFor(card, preferences, history) })),
  };
}

export async function similarEVs(evId, limit = 4) {
  const target = await EV.findById(evId).populate('brandId', 'name').lean();
  if (!target) return null;
  const base = toCard(target);
  const others = await EV.find({ _id: { $ne: target._id }, name: { $ne: target.name } }).populate('brandId', 'name').lean();
  const scored = others
    .map((ev) => { const card = toCard(ev); return { ...card, score: Math.round(similarity(card, base) * 100) }; })
    .sort((a, b) => b.score - a.score);
  return onePerModel(scored, limit, new Set([modelKey(base)])).map((card) => ({ ...card, reason: `${card.score}% spec match` }));
}

export async function alsoWishlisted(evId, limit = 4) {
  const id = new mongoose.Types.ObjectId(evId);
  const rows = await Wishlist.aggregate([
    { $match: { evId: id } },
    { $lookup: { from: 'wishlists', localField: 'userId', foreignField: 'userId', as: 'other' } },
    { $unwind: '$other' },
    { $match: { 'other.evId': { $ne: id } } },
    { $group: { _id: '$other.evId', count: { $sum: 1 } } },
    // k-anonymity: never reveal a pairing backed by fewer than MIN_CO_SAVES users,
    // otherwise one person's wishlist could be inferred from a single co-save.
    { $match: { count: { $gte: MIN_CO_SAVES } } },
    { $sort: { count: -1 } },
    { $limit: limit * 3 },
  ]);
  if (!rows.length) return [];
  const evs = await EV.find({ _id: { $in: rows.map((row) => row._id) } }).populate('brandId', 'name').lean();
  const byId = new Map(evs.map((ev) => [String(ev._id), ev]));
  const cards = rows.filter((row) => byId.has(String(row._id))).map((row) => ({
    ...toCard(byId.get(String(row._id))),
    reason: `Saved by ${row.count} ${row.count === 1 ? 'person' : 'people'} who saved this`,
  }));
  return onePerModel(cards, limit);
}

// Self-check: node src/services/recommendationService.js
if (import.meta.url === `file://${process.argv[1]}`) {
  const a = { bodyType: 'SUV', brand: 'Tata', priceExShowroom: 1500000, realWorldRangeKm: 300, batteryKwh: 40 };
  const b = { ...a, brand: 'MG', priceExShowroom: 1600000 };
  const c = { bodyType: 'Sedan', brand: 'BYD', priceExShowroom: 4500000, realWorldRangeKm: 500, batteryKwh: 82 };
  assert.equal(similarity(a, a), 1);
  assert.ok(similarity(a, b) > similarity(a, c), 'closer specs rank higher');
  const prefs = { maxPriceLakh: 16, bodyType: 'SUV' };
  assert.ok(personalizedScore(a, prefs) > personalizedScore(c, prefs), 'budget SUV beats pricey sedan');
  assert.equal(personalizedScore(a, {}), 0);
  console.log('recommendationService self-check passed');
}
