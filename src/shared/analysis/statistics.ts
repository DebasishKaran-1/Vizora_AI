export function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

export function average(values: number[]): number {
  return values.length === 0 ? 0 : sum(values) / values.length;
}

export function median(values: number[]): number {
  if (values.length === 0) {
    return 0;
  }

  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);

  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
}

export function standardDeviation(values: number[]): number {
  if (values.length < 2) {
    return 0;
  }

  const mean = average(values);
  const variance = average(values.map((value) => (value - mean) ** 2));

  return Math.sqrt(variance);
}

export function percentile(values: number[], percentileValue: number): number {
  if (values.length === 0) {
    return 0;
  }

  const sorted = [...values].sort((a, b) => a - b);
  const index = (sorted.length - 1) * percentileValue;
  const lower = Math.floor(index);
  const upper = Math.ceil(index);

  if (lower === upper) {
    return sorted[lower];
  }

  return sorted[lower] + (sorted[upper] - sorted[lower]) * (index - lower);
}

export function pearsonCorrelation(xValues: number[], yValues: number[]): number | null {
  const length = Math.min(xValues.length, yValues.length);

  if (length < 2) {
    return null;
  }

  const x = xValues.slice(0, length);
  const y = yValues.slice(0, length);
  const xMean = average(x);
  const yMean = average(y);
  let numerator = 0;
  let xDenominator = 0;
  let yDenominator = 0;

  for (let index = 0; index < length; index += 1) {
    const xDiff = x[index] - xMean;
    const yDiff = y[index] - yMean;
    numerator += xDiff * yDiff;
    xDenominator += xDiff ** 2;
    yDenominator += yDiff ** 2;
  }

  const denominator = Math.sqrt(xDenominator * yDenominator);
  return denominator === 0 ? null : numerator / denominator;
}

export function growthPercent(previous: number, current: number): number | null {
  return previous === 0 ? null : (current - previous) / previous;
}

export function variance(actual: number, target: number): number {
  return actual - target;
}

export function variancePercent(actual: number, target: number): number | null {
  return target === 0 ? null : (actual - target) / target;
}

export function contributionPercent(part: number, total: number): number | null {
  return total === 0 ? null : part / total;
}

// Herfindahl-Hirschman Index: sum of squared group shares, conventionally scaled to 0-10000
// (a single group holding 100% of `shares` scores the maximum 10000; many equal-sized groups
// score near 10000/n). Shares must be fractions of a common total (e.g. contributionPercent
// outputs); callers are responsible for excluding or handling negative totals, since a
// concentration ratio is not meaningful against a negative base.
export function herfindahlIndex(shares: number[]): number {
  return shares.reduce((total, share) => total + (share * 100) ** 2, 0);
}

export function cagr(beginning: number, ending: number, years: number): number | null {
  if (beginning <= 0 || years <= 0) {
    return null;
  }

  return (ending / beginning) ** (1 / years) - 1;
}
