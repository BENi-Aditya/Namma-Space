/**
 * SAGA's 3D segmentation, on the features it trained (SegAnyGaussians, saga_gui.py fetch_data):
 *
 *   gate    = sigmoid(w * scale + b)                    the "scale gate", 32 numbers
 *   query   = unit(unit(rendered feature at the click) * gate)
 *   score_i = (unit(feature_i * gate) . query + 1) / 2  for every Gaussian
 *   chosen  = score_i > threshold                       (several clicks: the best score of any)
 *
 * Features are stored as signed bytes, one unit row of 32 per Gaussian, so a scale or sign factor
 * cancels in every cosine. Pure functions over typed arrays; no DOM, no engine.
 */
export const DIM = 32;

export function gatesAt(weight: ArrayLike<number>, bias: ArrayLike<number>, scale: number): Float32Array {
  const gate = new Float32Array(DIM);
  for (let k = 0; k < DIM; k++) gate[k] = 1 / (1 + Math.exp(-(weight[k] * scale + bias[k])));
  return gate;
}

/** 1 / |feature * gate| of every row. It depends on the scale only, so it is kept between clicks. */
export function inverseNorms(features: Int8Array, count: number, gate: Float32Array, out = new Float32Array(count)): Float32Array {
  const g2 = new Float32Array(DIM);
  for (let k = 0; k < DIM; k++) g2[k] = gate[k] * gate[k];
  for (let i = 0, at = 0; i < count; i++, at += DIM) {
    let sum = 0;
    for (let k = 0; k < DIM; k++) {
      const v = features[at + k];
      sum += v * v * g2[k];
    }
    out[i] = sum > 0 ? 1 / Math.sqrt(sum) : 0;
  }
  return out;
}

/**
 * The feature of a pixel: its Gaussians' features blended by their weights (what SAGA's
 * rasteriser renders), made unit, gated and made unit again. Null when nothing is there.
 */
export function queryFrom(features: Int8Array, rows: ArrayLike<number>, weights: ArrayLike<number>, gate: Float32Array): Float32Array | null {
  const blend = new Float64Array(DIM);
  for (let j = 0; j < rows.length; j++) {
    const at = rows[j] * DIM;
    let norm = 0;
    for (let k = 0; k < DIM; k++) norm += features[at + k] * features[at + k];
    if (!norm) continue;
    const w = weights[j] / Math.sqrt(norm);
    for (let k = 0; k < DIM; k++) blend[k] += features[at + k] * w;
  }
  let norm = 0;
  for (let k = 0; k < DIM; k++) norm += blend[k] * blend[k];
  if (!norm) return null;
  const query = new Float32Array(DIM);
  let gated = 0;
  for (let k = 0; k < DIM; k++) {
    query[k] = (blend[k] / Math.sqrt(norm)) * gate[k];
    gated += query[k] * query[k];
  }
  if (!gated) return null;
  for (let k = 0; k < DIM; k++) query[k] /= Math.sqrt(gated);
  return query;
}

/** `(cosine + 1) / 2` of every row against the best of the queries (the score in SAGA's GUI). */
export function scores(features: Int8Array, count: number, gate: Float32Array, inverse: Float32Array, queries: Float32Array[], out = new Float32Array(count)): Float32Array {
  const q = queries.length;
  if (!q) return out.fill(0);
  // gate * query, so a row needs one multiply per number
  const w = new Float32Array(q * DIM);
  for (let j = 0; j < q; j++) for (let k = 0; k < DIM; k++) w[j * DIM + k] = queries[j][k] * gate[k];
  for (let i = 0, at = 0; i < count; i++, at += DIM) {
    let best = -Infinity;
    for (let j = 0, o = 0; j < q; j++, o += DIM) {
      let dot = 0;
      for (let k = 0; k < DIM; k++) dot += features[at + k] * w[o + k];
      if (dot > best) best = dot;
    }
    out[i] = (best * inverse[i] + 1) / 2;
  }
  return out;
}

/** Rows (in increasing order) that pass the threshold for the positive prompts and not the negative ones. */
export function choose(positive: Float32Array, negative: Float32Array | null, threshold: number, skip: Uint8Array | null): Uint32Array {
  const n = positive.length;
  let count = 0;
  for (let i = 0; i < n; i++) if (positive[i] > threshold && !(negative && negative[i] > threshold) && !(skip && skip[i])) count++;
  const out = new Uint32Array(count);
  for (let i = 0, at = 0; i < n; i++) if (positive[i] > threshold && !(negative && negative[i] > threshold) && !(skip && skip[i])) out[at++] = i;
  return out;
}
