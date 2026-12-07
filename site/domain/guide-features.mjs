const minFeatureGames = 1000;
const minFeatureGain = 0.05;

/** @typedef {{games: number, mean?: number, placementCounts?: number[], observedOn?: string}} FeatureReference */

/** @param {FeatureReference | undefined} reference
 * @param {string | undefined} observedOn */
function nativeReferenceMean(reference, observedOn) {
  if (!reference || !observedOn || reference.observedOn !== observedOn) return undefined;
  const { games, mean, placementCounts } = reference;
  if (!Number.isInteger(games) || games <= 0 || typeof mean !== "number" ||
      !Array.isArray(placementCounts) || placementCounts.length !== 8 ||
      placementCounts.some(count => !Number.isInteger(count) || count < 0) ||
      placementCounts.reduce((total, count) => total + count, 0) !== games) return undefined;
  const expected = placementCounts.reduce((total, count, place) => total + count * (place + 1), 0) / games;
  return Math.abs(mean - expected) <= 1e-9 ? mean : undefined;
}

/** @param {{games: number, mean?: number, winRate?: number, observedOn?: string, featureOf?: {clusterId?: string},
 * featureReference?: FeatureReference}} sample
 * @param {number | undefined} systemMean */
export function featureReviewReason(sample, systemMean) {
  const { games, mean, winRate } = sample;
  if (!Number.isInteger(games) || games < minFeatureGames || typeof mean !== "number" || !(mean >= 1 && mean <= 8) ||
      typeof winRate !== "number" || !(winRate >= 0 && winRate <= 1)) return "样本不足";
  const reference = sample.featureOf?.clusterId ? nativeReferenceMean(sample.featureReference, sample.observedOn) : systemMean;
  if (systemMean === undefined || !(systemMean >= 1 && systemMean <= 8) || reference === undefined) return "体系基准待复核";
  if (Math.min(systemMean, reference) - mean + Number.EPSILON * 8 < minFeatureGain) return "特色条件未加分";
  return undefined;
}
