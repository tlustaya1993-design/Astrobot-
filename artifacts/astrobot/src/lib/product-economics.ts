// Money is entered in roubles. A blank field is unknown, not a zero-cost service.
export function expense(value: string): number | null {
  const normalized = value.trim().replace(',', '.');
  if (!/^\d+(?:\.\d+)?$/.test(normalized)) return null;
  const amount = Number(normalized);
  return Number.isFinite(amount) ? amount : null;
}

export function economics(net: number, userDays: number, fees: number | null,
  models: number | null, infrastructure: number | null) {
  if (!(net > 0) || !Number.isFinite(net) || fees == null || models == null || infrastructure == null) return null;
  const costs = fees + models + infrastructure;
  // Compare in kopecks so a result of exactly 70% never passes.
  const headroom = Math.round(net * 100) * 3 - Math.round(costs * 100) * 10;
  return {
    margin: 100 * (net - costs) / net,
    passes: headroom > 0,
    // Largest *additional* whole-kopeck daily spend compatible with strict >70%.
    extraPerDay: userDays > 0 ? Math.max(0, Math.floor((headroom - 1) / (userDays * 10))) / 100 : null,
  };
}

export function fullUse(net: number, credits: number, fees: number | null, costPerUnit: number | null) {
  if (!(net > 0 && credits > 0) || fees == null) return null;
  return {
    exclusiveLimit: (net * 0.30 - fees) / credits,
    margin: costPerUnit == null ? null : 100 * (net - fees - credits * costPerUnit) / net,
  };
}
