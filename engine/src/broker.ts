import type { MarginType, Position } from '../../shared/types.ts';

export interface InstrumentInfo {
  symbol: string;
  tickSize: number;
  qtyStep: number;
  minOrderQty: number;
  maxOrderQty: number;
  minNotionalValue: number;
  maxLeverage: number;
  maintenanceMarginRate: number;
}

export interface PlaceOrderParams {
  symbol: string;
  side: 'LONG' | 'SHORT';
  orderType: 'Market' | 'Limit';
  qty: number;
  price?: number;
  reduceOnly?: boolean;
  takeProfit?: number | null;
  stopLoss?: number | null;
  orderLinkId?: string;
}

export interface OrderExecutionResult {
  orderId: string;
  executedQty: number;
  avgPrice: number;
  status: 'FILLED' | 'PLACED';
}

export interface BrokerConnectionResult {
  ok: boolean;
  message: string;
  accountType?: 'UTA' | 'CLASSIC' | 'PAPER';
  positionMode?: 'ONE_WAY' | 'HEDGE';
  usdtEquity?: number;
  usdtAvailable?: number;
  permissions?: string[];
}

export interface IBroker {
  readonly mode: 'PAPER' | 'LIVE';
  testConnection(): Promise<BrokerConnectionResult>;
  getInstrumentInfo(symbol: string): Promise<InstrumentInfo>;
  getUsdtFuturesBalance(): Promise<{ marginBalance: number; availableBalance: number; totalWalletBalance: number }>;
  getOpenPositions(): Promise<Position[]>;
  getMarketPrice(symbol: string): Promise<number | null>;
  ensureLeverageAndMargin(symbol: string, leverage: number, marginType: MarginType): Promise<void>;
  placeOrder(params: PlaceOrderParams): Promise<OrderExecutionResult>;
  setTradingStop(symbol: string, side: 'LONG' | 'SHORT', takeProfit: number | null, stopLoss: number | null): Promise<void>;
}
