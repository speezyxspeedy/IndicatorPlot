import { beforeEach, describe, expect, it } from 'vitest';
import type { Candle } from '../shared/types.ts';
import { IndicatorDatabase } from '../server/db/database.ts';
import { MarketDataService } from '../server/market/provider.ts';
import { PaperTradingEngine } from '../server/paper/engine.ts';

const SAMPLE_CANDLE: Candle = {
  timestamp: '2026-11-01T12:00:00.000Z',
  time: 1793534400,
  open: 100,
  high: 102,
  low: 98,
  close: 100,
  volume: 10000,
};

describe('Paper Trading Engine & Risk Validation Service', () => {
  let db: IndicatorDatabase;
  let market: MarketDataService;
  let engine: PaperTradingEngine;

  beforeEach(async () => {
    db = await IndicatorDatabase.create(':memory:');
    market = new MarketDataService(db);
    engine = new PaperTradingEngine(db, market);
    // Remove cooldown for deterministic unit tests unless testing cooldown explicitly
    engine.updateRiskLimits({ cooldownSeconds: 0 });
  });

  it('executes a market buy order with deterministic fees and slippage, and logs immutable events', () => {
    const res = engine.createOrder({
      symbol: 'NVDA',
      side: 'buy',
      orderType: 'market',
      quantity: 50,
      referenceCandle: SAMPLE_CANDLE,
    });

    expect(res.riskValidation.approved).toBe(true);
    expect(res.order.status).toBe('filled');
    // 5 bps slippage on $100 = $100.05
    expect(res.order.fillPrice).toBeCloseTo(100.05, 4);
    // 10 bps fee on 50 * 100.05 = 5002.50 -> $5.0025
    expect(res.order.fee).toBeCloseTo(5.0025, 4);
    expect(res.portfolio.cashBalance).toBeCloseTo(100000 - 5002.5 - 5.0025, 2);
    expect(res.portfolio.positions.length).toBe(1);
    expect(res.portfolio.recentEvents.some((e) => e.eventType === 'ORDER_FILLED')).toBe(true);
    expect(res.portfolio.recentEvents.some((e) => e.eventType === 'POSITION_OPENED')).toBe(true);
  });

  it('places a pending limit order, modifies it, and cancels it cleanly', () => {
    const created = engine.createOrder({
      symbol: 'AAPL',
      side: 'buy',
      orderType: 'limit',
      quantity: 20,
      limitPrice: 90, // Below candle low of 98 -> stays pending
      referenceCandle: SAMPLE_CANDLE,
    });

    expect(created.order.status).toBe('pending');
    expect(created.portfolio.pendingOrdersCount).toBe(1);

    const modified = engine.modifyOrder(created.order.id, { quantity: 25, limitPrice: 92 });
    expect(modified.order.quantity).toBe(25);
    expect(modified.order.limitPrice).toBe(92);

    const cancelled = engine.cancelOrder(created.order.id);
    expect(cancelled.order.status).toBe('cancelled');
    expect(cancelled.portfolio.pendingOrdersCount).toBe(0);
    expect(cancelled.portfolio.recentEvents.some((e) => e.eventType === 'ORDER_CANCELLED')).toBe(true);
  });

  it('supports partial fills on limit orders', () => {
    const res = engine.createOrder({
      symbol: 'MSFT',
      side: 'buy',
      orderType: 'limit',
      quantity: 40,
      limitPrice: 100, // Within candle low 98..high 102
      referenceCandle: SAMPLE_CANDLE,
      maxFillFraction: 0.5,
    });

    expect(res.order.status).toBe('partially_filled');
    expect(res.order.filledQuantity).toBe(20);
    expect(res.portfolio.positions[0].quantity).toBe(20);
    expect(res.portfolio.recentEvents.some((e) => e.eventType === 'ORDER_PARTIAL_FILL')).toBe(true);
  });

  it('rejects orders violating insufficient balance, invalid quantity, max order value, and SL/TP rules', () => {
    // 1. Invalid quantity
    const badQty = engine.createOrder({
      symbol: 'NVDA',
      side: 'buy',
      orderType: 'market',
      quantity: -5,
      referenceCandle: SAMPLE_CANDLE,
    });
    expect(badQty.riskValidation.approved).toBe(false);
    expect(badQty.order.status).toBe('rejected');

    // 2. Exceeds max order value ($25,000 default)
    const tooLarge = engine.createOrder({
      symbol: 'NVDA',
      side: 'buy',
      orderType: 'market',
      quantity: 300, // ~$30,000
      referenceCandle: SAMPLE_CANDLE,
    });
    expect(tooLarge.riskValidation.approved).toBe(false);
    expect(tooLarge.riskValidation.rejectionReason).toMatch(/exceeds maximum allowed order value/i);

    // 3. Insufficient balance after setting tiny account balance
    engine.resetAccount(1000);
    const noFunds = engine.createOrder({
      symbol: 'NVDA',
      side: 'buy',
      orderType: 'market',
      quantity: 50, // $5,000 > $1,000
      referenceCandle: SAMPLE_CANDLE,
    });
    expect(noFunds.riskValidation.approved).toBe(false);
    expect(noFunds.riskValidation.rejectionReason).toMatch(/Insufficient simulated cash/i);

    // 4. Invalid stop-loss above entry on a buy order
    engine.resetAccount(100000);
    const badSl = engine.createOrder({
      symbol: 'NVDA',
      side: 'buy',
      orderType: 'market',
      quantity: 10,
      stopLoss: 110, // Invalid for buy at ~100.05
      referenceCandle: SAMPLE_CANDLE,
    });
    expect(badSl.riskValidation.approved).toBe(false);
    expect(badSl.riskValidation.rejectionReason).toMatch(/stop-loss/i);
  });

  it('closes an open simulated position and calculates realized P&L accurately', () => {
    const openRes = engine.createOrder({
      symbol: 'NVDA',
      side: 'buy',
      orderType: 'market',
      quantity: 50,
      referenceCandle: SAMPLE_CANDLE,
    });
    const posId = openRes.portfolio.positions[0].id;

    const higherCandle: Candle = { ...SAMPLE_CANDLE, close: 110, high: 112, low: 108 };
    const closeRes = engine.closePosition(posId, 'Take profit exit', higherCandle);

    expect(closeRes.order.status).toBe('filled');
    expect(closeRes.portfolio.positions.length).toBe(0);
    expect(closeRes.portfolio.realizedPnl).toBeGreaterThan(450); // ~+$500 minus slippage & fees
    expect(closeRes.portfolio.recentEvents.some((e) => e.eventType === 'POSITION_CLOSED')).toBe(true);
  });

  it('prevents duplicate order creation when the same idempotencyKey is replayed', () => {
    const first = engine.createOrder({
      symbol: 'NVDA',
      side: 'buy',
      orderType: 'market',
      quantity: 10,
      idempotencyKey: 'idem-key-123',
      referenceCandle: SAMPLE_CANDLE,
    });
    const second = engine.createOrder({
      symbol: 'NVDA',
      side: 'buy',
      orderType: 'market',
      quantity: 10,
      idempotencyKey: 'idem-key-123',
      referenceCandle: SAMPLE_CANDLE,
    });

    expect(first.duplicateDetected).toBe(false);
    expect(second.duplicateDetected).toBe(true);
    expect(second.order.id).toBe(first.order.id);
    expect(second.portfolio.positions[0].quantity).toBe(10);
  });
});
