import type { CopySettings, MarginType, Position, Side } from '../../shared/types.ts';
import type { InstrumentInfo } from './broker.ts';

export function countDecimals(step: number): number {
  if (!Number.isFinite(step) || step <= 0) return 0;
  const s = step.toString();
  if (s.includes('e-')) {
    const [, exp] = s.split('e-');
    return Number(exp) || 0;
  }
  const dot = s.indexOf('.');
  return dot === -1 ? 0 : s.length - dot - 1;
}

export function floorToStep(value: number, step: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(step) || step <= 0) return value;
  const decimals = countDecimals(step);
  const scale = 10 ** decimals;
  const stepInt = Math.round(step * scale);
  const valInt = Math.floor((value + 1e-12) * scale);
  const floored = Math.floor(valInt / stepInt) * stepInt;
  return Number((floored / scale).toFixed(decimals));
}

export function ceilToStep(value: number, step: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(step) || step <= 0) return value;
  const decimals = countDecimals(step);
  const scale = 10 ** decimals;
  const stepInt = Math.round(step * scale);
  const valInt = Math.ceil((value - 1e-12) * scale);
  const ceiled = Math.ceil(valInt / stepInt) * stepInt;
  return Number((ceiled / scale).toFixed(decimals));
}

export function roundToStep(value: number, step: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(step) || step <= 0) return value;
  const decimals = countDecimals(step);
  const scale = 10 ** decimals;
  const stepInt = Math.round(step * scale);
  const valInt = Math.round(value * scale);
  const rounded = Math.round(valInt / stepInt) * stepInt;
  return Number((rounded / scale).toFixed(decimals));
}

export function pricesMatch(a: number | null, b: number | null, tickSize: number): boolean {
  if (a == null && b == null) return true;
  if (a == null || b == null) return false;
  return Math.abs(a - b) <= tickSize * 0.51;
}

export interface SizingInput {
  master: Position;
  masterMarginBalance: number;
  userMarginBalance: number;
  userAvailableBalance: number;
  userCurrentUsedMargin: number;
  currentMarketPrice: number;
  instrument: InstrumentInfo;
  settings: CopySettings;
  ignoreDeviationGuard?: boolean;
}

export type SizingDecision =
  | {
      allowed: true;
      qty: number;
      execPrice: number;
      targetMarginUsdt: number;
      notionalUsdt: number;
      leverage: number;
      marginType: MarginType;
      takeProfit: number | null;
      stopLoss: number | null;
      unfavorableDeviationPct: number;
      usedMinQtyFallback: boolean;
    }
  | {
      allowed: false;
      status: 'SKIPPED_DEVIATION' | 'SKIPPED_MIN_QTY' | 'SKIPPED_RISK_CAP';
      reason: string;
      unfavorableDeviationPct: number;
    };

export function resolveLeverageAndMarginType(
  master: Position,
  instrumentMaxLeverage: number,
  settings: CopySettings
): { leverage: number; marginType: MarginType } {
  const rawLev =
    settings.leverageMode === 'CUSTOM'
      ? settings.customLeverage
      : master.leverage || settings.customLeverage;
  const leverage = Math.max(1, Math.min(rawLev, settings.maxLeverage, instrumentMaxLeverage));

  const marginType: MarginType =
    settings.marginModeOverride === 'FOLLOW_MASTER'
      ? master.marginType
      : settings.marginModeOverride;

  return { leverage, marginType };
}

export function resolveTargetTpSl(
  master: Position,
  execPrice: number,
  instrument: InstrumentInfo,
  settings: CopySettings
): { takeProfit: number | null; stopLoss: number | null } {
  const takeProfit =
    master.takeProfit != null && master.takeProfit > 0
      ? roundToStep(master.takeProfit, instrument.tickSize)
      : null;

  let stopLoss: number | null =
    master.stopLoss != null && master.stopLoss > 0
      ? roundToStep(master.stopLoss, instrument.tickSize)
      : null;

  if (stopLoss == null && settings.fallbackStopLossPct != null && settings.fallbackStopLossPct > 0) {
    const pct = settings.fallbackStopLossPct / 100;
    const rawSl = master.side === 'LONG' ? execPrice * (1 - pct) : execPrice * (1 + pct);
    stopLoss = roundToStep(rawSl, instrument.tickSize);
  }

  return { takeProfit, stopLoss };
}

export function evaluatePriceGuard(
  side: Side,
  masterEntry: number,
  currentPrice: number,
  takeProfit: number | null,
  stopLoss: number | null,
  maxUnfavorableDeviationPct: number
): { ok: boolean; unfavorableDeviationPct: number; reason?: string } {
  const unfavorableDeviationPct =
    side === 'LONG'
      ? ((currentPrice - masterEntry) / masterEntry) * 100
      : ((masterEntry - currentPrice) / masterEntry) * 100;

  if (stopLoss != null) {
    const breachedSl = side === 'LONG' ? currentPrice <= stopLoss : currentPrice >= stopLoss;
    if (breachedSl) {
      return {
        ok: false,
        unfavorableDeviationPct,
        reason: `Harga market (${currentPrice}) sudah melewati Stop Loss master (${stopLoss})`,
      };
    }
  }

  if (takeProfit != null) {
    const breachedTp = side === 'LONG' ? currentPrice >= takeProfit : currentPrice <= takeProfit;
    if (breachedTp) {
      return {
        ok: false,
        unfavorableDeviationPct,
        reason: `Harga market (${currentPrice}) sudah melewati Take Profit master (${takeProfit})`,
      };
    }
  }

  if (unfavorableDeviationPct > maxUnfavorableDeviationPct) {
    return {
      ok: false,
      unfavorableDeviationPct,
      reason: `Deviasi harga merugikan ${unfavorableDeviationPct.toFixed(2)}% melebihi batas ${maxUnfavorableDeviationPct}% (Master: ${masterEntry}, Market: ${currentPrice})`,
    };
  }

  return { ok: true, unfavorableDeviationPct };
}

export function calculateOrderSizing(input: SizingInput): SizingDecision {
  const {
    master,
    masterMarginBalance,
    userMarginBalance,
    userAvailableBalance,
    userCurrentUsedMargin,
    currentMarketPrice,
    instrument,
    settings,
    ignoreDeviationGuard = false,
  } = input;

  const execPrice =
    settings.entryMode === 'EXACT_LIMIT' ? roundToStep(master.entryPrice, instrument.tickSize) : currentMarketPrice;

  const { takeProfit, stopLoss } = resolveTargetTpSl(master, execPrice, instrument, settings);
  const guard = evaluatePriceGuard(
    master.side,
    master.entryPrice,
    currentMarketPrice,
    takeProfit,
    stopLoss,
    settings.maxUnfavorableDeviationPct
  );

  if (!ignoreDeviationGuard && settings.entryMode !== 'EXACT_LIMIT' && !guard.ok) {
    return {
      allowed: false,
      status: 'SKIPPED_DEVIATION',
      reason: guard.reason!,
      unfavorableDeviationPct: guard.unfavorableDeviationPct,
    };
  }

  const { leverage, marginType } = resolveLeverageAndMarginType(master, instrument.maxLeverage, settings);

  if (userMarginBalance <= 0 || userAvailableBalance <= 0) {
    return {
      allowed: false,
      status: 'SKIPPED_RISK_CAP',
      reason: 'Saldo futures tersedia tidak mencukupi (0 USDT)',
      unfavorableDeviationPct: guard.unfavorableDeviationPct,
    };
  }

  // 1. Raw target margin based on sizing mode
  let rawMargin = 0;
  if (settings.sizingMode === 'FIXED_MARGIN') {
    rawMargin = settings.fixedMarginUsdt;
  } else if (settings.sizingMode === 'RISK_TO_SL' && stopLoss != null && Math.abs(execPrice - stopLoss) > 0) {
    const riskUsdt = userMarginBalance * (settings.riskPerTradePct / 100);
    const stopDist = Math.abs(execPrice - stopLoss);
    const rawQty = riskUsdt / stopDist;
    const rawNotional = rawQty * execPrice;
    rawMargin = rawNotional / leverage;
  } else {
    // PROPORTIONAL_MARGIN (or fallback from RISK_TO_SL when master has no SL)
    const masterRatio = masterMarginBalance > 0 ? master.initialMargin / masterMarginBalance : 0;
    rawMargin = userMarginBalance * masterRatio * settings.riskMultiplier;
  }

  // 2. Apply risk caps (100% tradable pool = remaining USDT only, leaving 1% fee buffer)
  const maxPerTrade = userMarginBalance * (settings.maxMarginPerTradePct / 100);
  const totalMarginCap = userMarginBalance * (settings.maxTotalMarginUsagePct / 100);
  const remainingMarginRoom = Math.max(0, totalMarginCap - userCurrentUsedMargin);
  const safeAvailable = userAvailableBalance * 0.99;

  const cappedMargin = Math.min(rawMargin, maxPerTrade, remainingMarginRoom, safeAvailable);

  if (cappedMargin <= 0) {
    return {
      allowed: false,
      status: 'SKIPPED_RISK_CAP',
      reason: `Batas total penggunaan margin (${settings.maxTotalMarginUsagePct}%) tercapai`,
      unfavorableDeviationPct: guard.unfavorableDeviationPct,
    };
  }

  // 3. Convert to qty & enforce exchange step/min requirements
  const rawNotional = cappedMargin * leverage;
  let qty = floorToStep(rawNotional / execPrice, instrument.qtyStep);
  let actualNotional = qty * execPrice;
  let usedMinQtyFallback = false;

  if (qty < instrument.minOrderQty || actualNotional < instrument.minNotionalValue) {
    if (settings.fallbackToMinOrderQty) {
      const minQtyForNotional = ceilToStep(instrument.minNotionalValue / execPrice, instrument.qtyStep);
      const minValidQty = Math.min(
        instrument.maxOrderQty,
        Math.max(instrument.minOrderQty, minQtyForNotional)
      );
      const minValidNotional = minValidQty * execPrice;
      const minRequiredMargin = minValidNotional / leverage;

      if (minRequiredMargin <= Math.min(remainingMarginRoom, safeAvailable)) {
        qty = minValidQty;
        actualNotional = minValidNotional;
        usedMinQtyFallback = true;
      } else {
        return {
          allowed: false,
          status: 'SKIPPED_RISK_CAP',
          reason: `Sisa USDT ($${safeAvailable.toFixed(2)}) atau batas margin tidak cukup untuk minimum order Bybit (${minValidQty} ${master.symbol}, butuh margin $${minRequiredMargin.toFixed(2)})`,
          unfavorableDeviationPct: guard.unfavorableDeviationPct,
        };
      }
    } else {
      return {
        allowed: false,
        status: 'SKIPPED_MIN_QTY',
        reason: `Ukuran order (${qty} ${master.symbol}, $${actualNotional.toFixed(2)}) di bawah minimum Bybit (minQty=${instrument.minOrderQty}, minNotional=$${instrument.minNotionalValue})`,
        unfavorableDeviationPct: guard.unfavorableDeviationPct,
      };
    }
  }

  const finalQty = Math.min(qty, instrument.maxOrderQty);
  const finalNotional = finalQty * execPrice;
  const targetMarginUsdt = finalNotional / leverage;

  return {
    allowed: true,
    qty: finalQty,
    execPrice,
    targetMarginUsdt,
    notionalUsdt: finalNotional,
    leverage,
    marginType,
    takeProfit,
    stopLoss,
    unfavorableDeviationPct: guard.unfavorableDeviationPct,
    usedMinQtyFallback,
  };
}
