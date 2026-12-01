import mongoose from 'mongoose';
import { recommendForUser, similarEVs, alsoWishlisted } from '../services/recommendationService.js';

const clampLimit = (value, fallback) => Math.min(12, Math.max(1, Number.parseInt(value, 10) || fallback));

// GET /api/recommendations  (optional auth: personalized when logged in, popular otherwise)
export async function getRecommendations(req, res, next) {
  try {
    const { strategy, items } = await recommendForUser(req.user, clampLimit(req.query.limit, 6));
    res.json({ success: true, strategy, data: items });
  } catch (error) { next(error); }
}

// GET /api/evs/:id/similar  -> { similar, alsoSaved }
export async function getSimilarEVs(req, res, next) {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) return res.status(400).json({ success: false, message: 'Invalid vehicle id.' });
    const limit = clampLimit(req.query.limit, 4);
    const [similar, alsoSaved] = await Promise.all([similarEVs(id, limit), alsoWishlisted(id, limit)]);
    if (!similar) return res.status(404).json({ success: false, message: 'Vehicle not found.' });
    res.json({ success: true, data: { similar, alsoSaved } });
  } catch (error) { next(error); }
}
