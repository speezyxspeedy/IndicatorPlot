import crypto from 'node:crypto';
import type {
  Candle,
  OrderSide,
  OrderType,
  PaperAccountConfig,
  PaperOrder,
  PaperPortfolioSnapshot,
  PaperPosition,
  RiskLimits,
  RiskValidationResult,
  TradeEvent,
} from '../../shared/types.ts';
import type { IndicatorDatabase } from '../db/database.ts';
import type { MarketDataService } from '../market/provider.ts';
import { sanitizeSymbol } from '../market/provider.ts';
import { validatePaperOrderRisk } from '../risk/validator.ts';

export interface CreatePaperOrderParams {
  symbol: string;
  side: OrderSide;
  orderType: OrderType;
  quantity: number;
  limitPrice?: number | null;
  stopLoss?: number | null;
  takeProfit?: number | null;
  reason?: string;
  source?: 'manual' | 'agent_approved' | 'agent_autonomous';
  idempotencyKey?: string | null;
  /** Optional explicit reference candle (used in deterministic tests & candle-based execution) */
  referenceCandle?: Candle | null;
  /** Optional max fill ratio (0-1) to simulate partial fills on limit orders */
  maxFillFraction?: number;
}

export interface ModifyPaperOrderParams {
  quantity?: number;
  limitPrice?: number;
  stopLoss?: number | null;
  takeProfit?: number | null;
}

export interface PaperOrderExecutionResult {
  order: PaperOrder;
  riskValidation: RiskValidationResult;
  duplicateDetected: boolean;
  portfolio: PaperPortfolioSnapshot;
}

const DEFAULT_ACCOUNT_ID = 'default-paper-account';

export class PaperTradingEngine {
  private db: IndicatorDatabase;
  private marketService: MarketDataService;

  constructor(db: IndicatorDatabase, marketService: MarketDataService) {
    this.db = db;
    this.marketService = marketService;
  }

  private mapOrder(row: Record<string, unknown>): PaperOrder {
    return {
      id: String(row.id),
      accountId: String(row.account_id),
      symbol: String(row.symbol),
      side: row.side as OrderSide,
      orderType: row.order_type as OrderType,
      quantity: Number(row.quantity),
      filledQuantity: Number(row.filled_quantity),
      limitPrice: row.limit_price !== null && row.limit_price !== undefined ? Number(row.limit_price) : null,
      fillPrice: row.fill_price !== null && row.fill_price !== undefined ? Number(row.fill_price) : null,
      stopLoss: row.stop_loss !== null && row.stop_loss !== undefined ? Number(row.stop_loss) : null,
      takeProfit: row.take_profit !== null && row.take_profit !== undefined ? Number(row.take_profit) : null,
      fee: Number(row.fee),
      slippage: Number(row.slippage),
      status: row.status as PaperOrder['status'],
      source: row.source as PaperOrder['source'],
      reason: String(row.reason),
      rejectionReason: row.rejection_reason ? String(row.rejection_reason) : null,
      idempotencyKey: row.idempotency_key ? String(row.idempotency_key) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  private mapEvent(row: Record<string, unknown>): TradeEvent {
    return {
      id: String(row.id),
      accountId: String(row.account_id),
      orderId: row.order_id ? String(row.order_id) : null,
      positionId: row.position_id ? String(row.position_id) : null,
      eventType: row.event_type as TradeEvent['eventType'],
      symbol: row.symbol ? String(row.symbol) : null,
      side: row.side ? (row.side as OrderSide) : null,
      quantity: row.quantity !== null && row.quantity !== undefined ? Number(row.quantity) : null,
      price: row.price !== null && row.price !== undefined ? Number(row.price) : null,
      fee: Number(row.fee),
      realizedPnl: Number(row.realized_pnl),
      details: String(row.details),
      createdAt: String(row.created_at),
    };
  }

  private getLatestCandleForSymbol(symbol: string): { candle: Candle | null; stale: boolean } {
    const dataset = this.marketService.getCandles(symbol, '1h', 30);
    if (dataset.candles.length === 0) {
      return { candle: null, stale: true };
    }
    const latest = dataset.candles[dataset.candles.length - 1];
    const stale = dataset.freshness === 'stale';
    return { candle: latest, stale };
  }

  private recordEvent(event: Omit<TradeEvent, 'id' | 'createdAt'>): void {
    const now = new Date().toISOString();
    this.db.run(
      `INSERT INTO trade_events (
        id, account_id, order_id, position_id, event_type, symbol, side, quantity, price, fee, realized_pnl, details, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        `evt_${crypto.randomUUID().slice(0, 12)}`,
        event.accountId,
        event.orderId,
        event.positionId,
        event.eventType,
        event.symbol,
        event.side,
        event.quantity,
        event.price,
        event.fee,
        event.realizedPnl,
        event.details,
        now,
      ]
    );
  }

  private getDailyRealizedPnl(): number {
    const todayPrefix = new Date().toISOString().slice(0, 10);
    const row = this.db.get<{ total: number | null }>(
      `SELECT SUM(realized_pnl) AS total FROM trade_events WHERE account_id = ? AND created_at LIKE ?`,
      [DEFAULT_ACCOUNT_ID, `${todayPrefix}%`]
    );
    return Number(row?.total ?? 0);
  }

  public getPortfolio(): PaperPortfolioSnapshot {
    const settings = this.db.getApplicationSettings();
    const acc = this.db.get<{
      id: string;
      initial_balance: number;
      cash_balance: number;
      realized_pnl: number;
      total_fees_paid: number;
      fee_bps: number;
      slippage_bps: number;
    }>('SELECT * FROM paper_accounts WHERE id = ?', [DEFAULT_ACCOUNT_ID]);

    if (!acc) {
      throw new Error('Simulated paper account not initialized.');
    }

    const posRows = this.db.all('SELECT * FROM paper_positions WHERE account_id = ? ORDER BY opened_at DESC', [
      DEFAULT_ACCOUNT_ID,
    ]);

    let positionsValue = 0;
    let unrealizedPnl = 0;

    const positions: PaperPosition[] = posRows.map((row) => {
      const symbol = String(row.symbol);
      const quantity = Number(row.quantity);
      const avgEntryPrice = Number(row.avg_entry_price);
      const { candle } = this.getLatestCandleForSymbol(symbol);
      const currentPrice = candle ? candle.close : avgEntryPrice;
      const marketValue = Number((quantity * currentPrice).toFixed(2));
      const uPnl = Number(((currentPrice - avgEntryPrice) * quantity).toFixed(2));
      const uPnlPct = avgEntryPrice > 0 ? Number((((currentPrice - avgEntryPrice) / avgEntryPrice) * 100).toFixed(2)) : 0;

      positionsValue += marketValue;
      unrealizedPnl += uPnl;

      return {
        id: String(row.id),
        accountId: String(row.account_id),
        symbol,
        side: 'long',
        quantity,
        avgEntryPrice,
        currentPrice,
        marketValue,
        unrealizedPnl: uPnl,
        unrealizedPnlPct: uPnlPct,
        stopLoss: row.stop_loss !== null ? Number(row.stop_loss) : null,
        takeProfit: row.take_profit !== null ? Number(row.take_profit) : null,
        openedAt: String(row.opened_at),
        updatedAt: String(row.updated_at),
      };
    });

    const cashBalance = Number(acc.cash_balance);
    const totalEquity = Number((cashBalance + positionsValue).toFixed(2));
    const riskUtilizationPct =
      totalEquity > 0 ? Number(((positionsValue / totalEquity) * 100).toFixed(2)) : 0;

    const pendingOrderRows = this.db.all(
      `SELECT * FROM paper_orders WHERE account_id = ? AND status IN ('pending', 'partially_filled') ORDER BY created_at DESC`,
      [DEFAULT_ACCOUNT_ID]
    );
    const recentOrderRows = this.db.all(
      `SELECT * FROM paper_orders WHERE account_id = ? ORDER BY created_at DESC LIMIT 60`,
      [DEFAULT_ACCOUNT_ID]
    );
    const recentEventRows = this.db.all(
      `SELECT * FROM trade_events WHERE account_id = ? ORDER BY created_at DESC LIMIT 80`,
      [DEFAULT_ACCOUNT_ID]
    );

    return {
      accountId: acc.id,
      initialBalance: Number(acc.initial_balance),
      cashBalance: Number(cashBalance.toFixed(2)),
      positionsValue: Number(positionsValue.toFixed(2)),
      totalEquity,
      realizedPnl: Number(Number(acc.realized_pnl).toFixed(2)),
      unrealizedPnl: Number(unrealizedPnl.toFixed(2)),
      dailyRealizedPnl: Number(this.getDailyRealizedPnl().toFixed(2)),
      totalFeesPaid: Number(Number(acc.total_fees_paid).toFixed(2)),
      openPositionsCount: positions.length,
      pendingOrdersCount: pendingOrderRows.length,
      riskUtilizationPct,
      positions,
      pendingOrders: pendingOrderRows.map((r) => this.mapOrder(r)),
      recentOrders: recentOrderRows.map((r) => this.mapOrder(r)),
      recentEvents: recentEventRows.map((r) => this.mapEvent(r)),
      config: {
        initialBalance: Number(acc.initial_balance),
        feeBps: Number(acc.fee_bps),
        slippageBps: Number(acc.slippage_bps),
      },
      riskLimits: settings.riskLimits,
    };
  }

  public previewOrderRisk(params: CreatePaperOrderParams): RiskValidationResult {
    const cleanSymbol = sanitizeSymbol(params.symbol);
    const portfolio = this.getPortfolio();
    const refLookup = params.referenceCandle
      ? { candle: params.referenceCandle, stale: false }
      : this.getLatestCandleForSymbol(cleanSymbol);

    const lastOrderRow = this.db.get<{ created_at: string }>(
      `SELECT created_at FROM paper_orders WHERE account_id = ? AND status != 'rejected' ORDER BY created_at DESC LIMIT 1`,
      [DEFAULT_ACCOUNT_ID]
    );

    return validatePaperOrderRisk({
      symbol: cleanSymbol,
      side: params.side,
      orderType: params.orderType,
      quantity: params.quantity,
      limitPrice: params.limitPrice ?? null,
      stopLoss: params.stopLoss ?? null,
      takeProfit: params.takeProfit ?? null,
      referencePrice: refLookup.candle ? refLookup.candle.close : null,
      dataStaleForMarketOrder: refLookup.stale,
      cashBalance: portfolio.cashBalance,
      totalEquity: portfolio.totalEquity,
      dailyRealizedPnl: portfolio.dailyRealizedPnl,
      openPositions: portfolio.positions,
      lastOrderCreatedAt: lastOrderRow?.created_at ?? null,
      riskLimits: portfolio.riskLimits,
      accountConfig: portfolio.config,
    });
  }

  public createOrder(params: CreatePaperOrderParams): PaperOrderExecutionResult {
    const cleanSymbol = sanitizeSymbol(params.symbol);
    const source = params.source ?? 'manual';
    const reason = (params.reason ?? 'Manual paper order').trim().slice(0, 500);

    // Duplicate protection via idempotency key
    if (params.idempotencyKey) {
      const existing = this.db.get(
        `SELECT * FROM paper_orders WHERE idempotency_key = ?`,
        [params.idempotencyKey]
      );
      if (existing) {
        const order = this.mapOrder(existing);
        return {
          order,
          riskValidation: {
            approved: order.status !== 'rejected',
            rejectionReason: order.rejectionReason,
            checks: [
              {
                rule: 'duplicate_protection',
                passed: true,
                message: 'Idempotent replay returned existing simulated order without creating a duplicate.',
              },
            ],
            estimatedOrderValue: (order.fillPrice ?? order.limitPrice ?? 0) * order.quantity,
            estimatedFee: order.fee,
            estimatedSlippage: order.slippage,
          },
          duplicateDetected: true,
          portfolio: this.getPortfolio(),
        };
      }
    }

    const portfolioBefore = this.getPortfolio();
    const refLookup = params.referenceCandle
      ? { candle: params.referenceCandle, stale: false }
      : this.getLatestCandleForSymbol(cleanSymbol);

    const lastOrderRow = this.db.get<{ created_at: string }>(
      `SELECT created_at FROM paper_orders WHERE account_id = ? AND status != 'rejected' ORDER BY created_at DESC LIMIT 1`,
      [DEFAULT_ACCOUNT_ID]
    );

    const riskValidation = validatePaperOrderRisk({
      symbol: cleanSymbol,
      side: params.side,
      orderType: params.orderType,
      quantity: params.quantity,
      limitPrice: params.limitPrice ?? null,
      stopLoss: params.stopLoss ?? null,
      takeProfit: params.takeProfit ?? null,
      referencePrice: refLookup.candle ? refLookup.candle.close : null,
      dataStaleForMarketOrder: refLookup.stale,
      cashBalance: portfolioBefore.cashBalance,
      totalEquity: portfolioBefore.totalEquity,
      dailyRealizedPnl: portfolioBefore.dailyRealizedPnl,
      openPositions: portfolioBefore.positions,
      lastOrderCreatedAt: lastOrderRow?.created_at ?? null,
      riskLimits: portfolioBefore.riskLimits,
      accountConfig: portfolioBefore.config,
    });

    const orderId = `ord_${crypto.randomUUID().slice(0, 12)}`;
    const now = new Date().toISOString();

    if (!riskValidation.approved) {
      this.db.transaction(() => {
        this.db.run(
          `INSERT INTO paper_orders (
            id, account_id, symbol, side, order_type, quantity, filled_quantity, limit_price, fill_price,
            stop_loss, take_profit, fee, slippage, status, source, reason, rejection_reason, idempotency_key, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, NULL, ?, ?, 0, 0, 'rejected', ?, ?, ?, ?, ?, ?)`,
          [
            orderId,
            DEFAULT_ACCOUNT_ID,
            cleanSymbol,
            params.side,
            params.orderType,
            params.quantity,
            params.limitPrice ?? null,
            params.stopLoss ?? null,
            params.takeProfit ?? null,
            source,
            reason,
            riskValidation.rejectionReason,
            params.idempotencyKey ?? null,
            now,
            now,
          ]
        );

        this.recordEvent({
          accountId: DEFAULT_ACCOUNT_ID,
          orderId,
          positionId: null,
          eventType: 'ORDER_REJECTED',
          symbol: cleanSymbol,
          side: params.side,
          quantity: params.quantity,
          price: params.limitPrice ?? refLookup.candle?.close ?? null,
          fee: 0,
          realizedPnl: 0,
          details: `Order rejected by risk validation: ${riskValidation.rejectionReason}`,
        });
      });

      const rejectedRow = this.db.get('SELECT * FROM paper_orders WHERE id = ?', [orderId])!;
      return {
        order: this.mapOrder(rejectedRow),
        riskValidation,
        duplicateDetected: false,
        portfolio: this.getPortfolio(),
      };
    }

    // Approved by risk validator -> Determine execution
    const refCandle = refLookup.candle;
    const cfg = portfolioBefore.config;

    const shouldFillImmediately =
      params.orderType === 'market' ||
      (params.orderType === 'limit' &&
        refCandle !== null &&
        params.limitPrice !== null &&
        params.limitPrice !== undefined &&
        ((params.side === 'buy' && refCandle.low <= params.limitPrice) ||
          (params.side === 'sell' && refCandle.high >= params.limitPrice)));

    this.db.transaction(() => {
      if (!shouldFillImmediately) {
        // Store pending limit order
        this.db.run(
          `INSERT INTO paper_orders (
            id, account_id, symbol, side, order_type, quantity, filled_quantity, limit_price, fill_price,
            stop_loss, take_profit, fee, slippage, status, source, reason, rejection_reason, idempotency_key, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, NULL, ?, ?, 0, 0, 'pending', ?, ?, NULL, ?, ?, ?)`,
          [
            orderId,
            DEFAULT_ACCOUNT_ID,
            cleanSymbol,
            params.side,
            params.orderType,
            params.quantity,
            params.limitPrice ?? null,
            params.stopLoss ?? null,
            params.takeProfit ?? null,
            source,
            reason,
            params.idempotencyKey ?? null,
            now,
            now,
          ]
        );

        this.recordEvent({
          accountId: DEFAULT_ACCOUNT_ID,
          orderId,
          positionId: null,
          eventType: 'ORDER_CREATED',
          symbol: cleanSymbol,
          side: params.side,
          quantity: params.quantity,
          price: params.limitPrice ?? null,
          fee: 0,
          realizedPnl: 0,
          details: `Pending ${params.side.toUpperCase()} LIMIT order placed at $${params.limitPrice}.`,
        });
        return;
      }

      // Compute deterministic simulated fill price, slippage, partial fill, and fee
      const basePrice =
        params.orderType === 'market'
          ? refCandle!.close
          : params.side === 'buy'
          ? Math.min(params.limitPrice!, refCandle!.close)
          : Math.max(params.limitPrice!, refCandle!.close);

      const slipPerUnit =
        params.orderType === 'market' ? basePrice * (cfg.slippageBps / 10000) : 0;
      const fillPrice = Number(
        (params.side === 'buy' ? basePrice + slipPerUnit : Math.max(0.0001, basePrice - slipPerUnit)).toFixed(4)
      );

      // Support deterministic partial fill if requested or if limit order exceeds 20% of candle volume
      let fillFraction = 1;
      if (params.maxFillFraction !== undefined && params.maxFillFraction > 0 && params.maxFillFraction < 1) {
        fillFraction = params.maxFillFraction;
      } else if (params.orderType === 'limit' && refCandle && refCandle.volume > 0 && params.quantity > refCandle.volume * 0.2) {
        fillFraction = Math.max(0.25, Math.min(0.95, (refCandle.volume * 0.2) / params.quantity));
      }

      const filledQty = Number((params.quantity * fillFraction).toFixed(6));
      const isPartial = filledQty < params.quantity - 1e-9;
      const orderStatus: PaperOrder['status'] = isPartial ? 'partially_filled' : 'filled';
      const notional = filledQty * fillPrice;
      const fee = Number((notional * (cfg.feeBps / 10000)).toFixed(4));
      const totalSlippage = Number((slipPerUnit * filledQty).toFixed(4));

      this.db.run(
        `INSERT INTO paper_orders (
          id, account_id, symbol, side, order_type, quantity, filled_quantity, limit_price, fill_price,
          stop_loss, take_profit, fee, slippage, status, source, reason, rejection_reason, idempotency_key, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`,
        [
          orderId,
          DEFAULT_ACCOUNT_ID,
          cleanSymbol,
          params.side,
          params.orderType,
          params.quantity,
          filledQty,
          params.limitPrice ?? null,
          fillPrice,
          params.stopLoss ?? null,
          params.takeProfit ?? null,
          fee,
          totalSlippage,
          orderStatus,
          source,
          reason,
          params.idempotencyKey ?? null,
          now,
          now,
        ]
      );

      this.applyFillToPortfolio({
        orderId,
        symbol: cleanSymbol,
        side: params.side,
        filledQty,
        fillPrice,
        fee,
        stopLoss: params.stopLoss ?? null,
        takeProfit: params.takeProfit ?? null,
        isPartial,
        reason,
      });
    });

    const createdRow = this.db.get('SELECT * FROM paper_orders WHERE id = ?', [orderId])!;
    return {
      order: this.mapOrder(createdRow),
      riskValidation,
      duplicateDetected: false,
      portfolio: this.getPortfolio(),
    };
  }

  private applyFillToPortfolio(args: {
    orderId: string;
    symbol: string;
    side: OrderSide;
    filledQty: number;
    fillPrice: number;
    fee: number;
    stopLoss: number | null;
    takeProfit: number | null;
    isPartial: boolean;
    reason: string;
  }): void {
    const now = new Date().toISOString();
    const acc = this.db.get<{
      cash_balance: number;
      realized_pnl: number;
      total_fees_paid: number;
    }>('SELECT cash_balance, realized_pnl, total_fees_paid FROM paper_accounts WHERE id = ?', [DEFAULT_ACCOUNT_ID])!;

    const existingPos = this.db.get<{
      id: string;
      quantity: number;
      avg_entry_price: number;
      stop_loss: number | null;
      take_profit: number | null;
    }>('SELECT * FROM paper_positions WHERE account_id = ? AND symbol = ?', [DEFAULT_ACCOUNT_ID, args.symbol]);

    let newCash = Number(acc.cash_balance);
    let newRealizedPnl = Number(acc.realized_pnl);
    const newTotalFees = Number(acc.total_fees_paid) + args.fee;
    let tradeRealizedPnl = 0;
    let positionId: string | null = existingPos?.id ?? null;

    if (args.side === 'buy') {
      newCash -= args.filledQty * args.fillPrice + args.fee;

      if (existingPos) {
        const prevQty = Number(existingPos.quantity);
        const prevAvg = Number(existingPos.avg_entry_price);
        const totalQty = Number((prevQty + args.filledQty).toFixed(6));
        const newAvg = Number(((prevQty * prevAvg + args.filledQty * args.fillPrice) / totalQty).toFixed(4));

        this.db.run(
          `UPDATE paper_positions
           SET quantity = ?, avg_entry_price = ?, stop_loss = COALESCE(?, stop_loss), take_profit = COALESCE(?, take_profit), updated_at = ?
           WHERE id = ?`,
          [totalQty, newAvg, args.stopLoss, args.takeProfit, now, existingPos.id]
        );
      } else {
        positionId = `pos_${crypto.randomUUID().slice(0, 12)}`;
        this.db.run(
          `INSERT INTO paper_positions (
            id, account_id, symbol, side, quantity, avg_entry_price, stop_loss, take_profit, opened_at, updated_at
          ) VALUES (?, ?, ?, 'long', ?, ?, ?, ?, ?, ?)`,
          [
            positionId,
            DEFAULT_ACCOUNT_ID,
            args.symbol,
            args.filledQty,
            args.fillPrice,
            args.stopLoss,
            args.takeProfit,
            now,
            now,
          ]
        );

        this.recordEvent({
          accountId: DEFAULT_ACCOUNT_ID,
          orderId: args.orderId,
          positionId,
          eventType: 'POSITION_OPENED',
          symbol: args.symbol,
          side: 'buy',
          quantity: args.filledQty,
          price: args.fillPrice,
          fee: args.fee,
          realizedPnl: 0,
          details: `Opened simulated LONG position: ${args.filledQty} ${args.symbol} @ $${args.fillPrice}.`,
        });
      }
    } else {
      // Sell reduces or closes long position
      if (!existingPos) {
        throw new Error(`No open simulated position found for ${args.symbol}.`);
      }
      const prevQty = Number(existingPos.quantity);
      const avgEntry = Number(existingPos.avg_entry_price);
      const sellQty = Math.min(prevQty, args.filledQty);
      const grossPnl = (args.fillPrice - avgEntry) * sellQty;
      tradeRealizedPnl = Number((grossPnl - args.fee).toFixed(4));
      newCash += sellQty * args.fillPrice - args.fee;
      newRealizedPnl += tradeRealizedPnl;

      const remainingQty = Number((prevQty - sellQty).toFixed(6));
      if (remainingQty <= 1e-6) {
        this.db.run('DELETE FROM paper_positions WHERE id = ?', [existingPos.id]);
        this.recordEvent({
          accountId: DEFAULT_ACCOUNT_ID,
          orderId: args.orderId,
          positionId: existingPos.id,
          eventType: 'POSITION_CLOSED',
          symbol: args.symbol,
          side: 'sell',
          quantity: sellQty,
          price: args.fillPrice,
          fee: args.fee,
          realizedPnl: tradeRealizedPnl,
          details: `Closed simulated position ${args.symbol} (${sellQty} @ $${args.fillPrice}). Realized P&L: $${tradeRealizedPnl.toFixed(2)}.`,
        });
      } else {
        this.db.run('UPDATE paper_positions SET quantity = ?, updated_at = ? WHERE id = ?', [
          remainingQty,
          now,
          existingPos.id,
        ]);
      }
    }

    this.db.run(
      `UPDATE paper_accounts SET cash_balance = ?, realized_pnl = ?, total_fees_paid = ?, updated_at = ? WHERE id = ?`,
      [Number(newCash.toFixed(4)), Number(newRealizedPnl.toFixed(4)), Number(newTotalFees.toFixed(4)), now, DEFAULT_ACCOUNT_ID]
    );

    this.recordEvent({
      accountId: DEFAULT_ACCOUNT_ID,
      orderId: args.orderId,
      positionId,
      eventType: args.isPartial ? 'ORDER_PARTIAL_FILL' : 'ORDER_FILLED',
      symbol: args.symbol,
      side: args.side,
      quantity: args.filledQty,
      price: args.fillPrice,
      fee: args.fee,
      realizedPnl: tradeRealizedPnl,
      details: `${args.isPartial ? 'Partially filled' : 'Filled'} ${args.side.toUpperCase()} ${args.filledQty} ${args.symbol} @ $${args.fillPrice} (Fee: $${args.fee.toFixed(2)}). ${args.reason}`,
    });
  }

  public modifyOrder(orderId: string, patch: ModifyPaperOrderParams): { order: PaperOrder; portfolio: PaperPortfolioSnapshot } {
    const row = this.db.get('SELECT * FROM paper_orders WHERE id = ? AND account_id = ?', [
      orderId,
      DEFAULT_ACCOUNT_ID,
    ]);
    if (!row) {
      throw new Error(`Paper order "${orderId}" not found.`);
    }
    const order = this.mapOrder(row);
    if (order.status !== 'pending' && order.status !== 'partially_filled') {
      throw new Error(`Order "${orderId}" has status "${order.status}" and cannot be modified.`);
    }

    const newQuantity = patch.quantity !== undefined ? patch.quantity : order.quantity;
    const newLimitPrice = patch.limitPrice !== undefined ? patch.limitPrice : order.limitPrice;
    const newStopLoss = patch.stopLoss !== undefined ? patch.stopLoss : order.stopLoss;
    const newTakeProfit = patch.takeProfit !== undefined ? patch.takeProfit : order.takeProfit;

    if (newQuantity <= order.filledQuantity) {
      throw new Error(`Updated quantity (${newQuantity}) must exceed already filled quantity (${order.filledQuantity}).`);
    }

    // Re-run independent risk check on modified parameters
    const riskCheck = this.previewOrderRisk({
      symbol: order.symbol,
      side: order.side,
      orderType: order.orderType,
      quantity: newQuantity,
      limitPrice: newLimitPrice,
      stopLoss: newStopLoss,
      takeProfit: newTakeProfit,
    });

    if (!riskCheck.approved) {
      throw new Error(`Modified order failed risk validation: ${riskCheck.rejectionReason}`);
    }

    const now = new Date().toISOString();
    this.db.transaction(() => {
      this.db.run(
        `UPDATE paper_orders
         SET quantity = ?, limit_price = ?, stop_loss = ?, take_profit = ?, updated_at = ?
         WHERE id = ?`,
        [newQuantity, newLimitPrice, newStopLoss, newTakeProfit, now, orderId]
      );

      this.recordEvent({
        accountId: DEFAULT_ACCOUNT_ID,
        orderId,
        positionId: null,
        eventType: 'ORDER_MODIFIED',
        symbol: order.symbol,
        side: order.side,
        quantity: newQuantity,
        price: newLimitPrice,
        fee: 0,
        realizedPnl: 0,
        details: `Modified pending order ${orderId}: qty=${newQuantity}, limit=$${newLimitPrice ?? 'N/A'}.`,
      });
    });

    const updated = this.mapOrder(this.db.get('SELECT * FROM paper_orders WHERE id = ?', [orderId])!);
    return { order: updated, portfolio: this.getPortfolio() };
  }

  public cancelOrder(orderId: string): { order: PaperOrder; portfolio: PaperPortfolioSnapshot } {
    const row = this.db.get('SELECT * FROM paper_orders WHERE id = ? AND account_id = ?', [
      orderId,
      DEFAULT_ACCOUNT_ID,
    ]);
    if (!row) {
      throw new Error(`Paper order "${orderId}" not found.`);
    }
    const order = this.mapOrder(row);
    if (order.status !== 'pending' && order.status !== 'partially_filled') {
      throw new Error(`Order "${orderId}" has status "${order.status}" and cannot be cancelled.`);
    }

    const now = new Date().toISOString();
    this.db.transaction(() => {
      this.db.run(`UPDATE paper_orders SET status = 'cancelled', updated_at = ? WHERE id = ?`, [now, orderId]);
      this.recordEvent({
        accountId: DEFAULT_ACCOUNT_ID,
        orderId,
        positionId: null,
        eventType: 'ORDER_CANCELLED',
        symbol: order.symbol,
        side: order.side,
        quantity: order.quantity - order.filledQuantity,
        price: order.limitPrice,
        fee: 0,
        realizedPnl: 0,
        details: `Cancelled remaining quantity of order ${orderId} (${order.symbol}).`,
      });
    });

    const updated = this.mapOrder(this.db.get('SELECT * FROM paper_orders WHERE id = ?', [orderId])!);
    return { order: updated, portfolio: this.getPortfolio() };
  }

  public closePosition(
    positionIdOrSymbol: string,
    reason = 'Manual position close',
    referenceCandle?: Candle | null
  ): PaperOrderExecutionResult {
    const row = this.db.get<{
      id: string;
      symbol: string;
      quantity: number;
    }>(
      `SELECT id, symbol, quantity FROM paper_positions WHERE account_id = ? AND (id = ? OR symbol = ?)`,
      [DEFAULT_ACCOUNT_ID, positionIdOrSymbol, positionIdOrSymbol.toUpperCase()]
    );

    if (!row) {
      throw new Error(`Open simulated position "${positionIdOrSymbol}" not found.`);
    }

    return this.createOrder({
      symbol: row.symbol,
      side: 'sell',
      orderType: 'market',
      quantity: Number(row.quantity),
      reason,
      source: 'manual',
      referenceCandle,
    });
  }

  /**
   * Evaluate pending limit orders and open position stop-loss / take-profit against a newly observed candle.
   * Uses strictly available candle OHLC (never future candles).
   */
  public evaluateCandleTriggers(symbol: string, candle: Candle): { triggeredEvents: string[] } {
    const cleanSymbol = sanitizeSymbol(symbol);
    const triggeredEvents: string[] = [];
    const portfolio = this.getPortfolio();

    // 1. Check pending limit orders
    for (const order of portfolio.pendingOrders) {
      if (order.symbol !== cleanSymbol || order.limitPrice === null) continue;
      const remainingQty = Number((order.quantity - order.filledQuantity).toFixed(6));
      if (remainingQty <= 0) continue;

      const hitBuy = order.side === 'buy' && candle.low <= order.limitPrice;
      const hitSell = order.side === 'sell' && candle.high >= order.limitPrice;

      if (hitBuy || hitSell) {
        const fillPrice = order.limitPrice;
        const fee = Number((remainingQty * fillPrice * (portfolio.config.feeBps / 10000)).toFixed(4));
        const now = new Date().toISOString();

        this.db.transaction(() => {
          this.db.run(
            `UPDATE paper_orders
             SET filled_quantity = quantity, fill_price = ?, fee = fee + ?, status = 'filled', updated_at = ?
             WHERE id = ?`,
            [fillPrice, fee, now, order.id]
          );

          this.applyFillToPortfolio({
            orderId: order.id,
            symbol: cleanSymbol,
            side: order.side,
            filledQty: remainingQty,
            fillPrice,
            fee,
            stopLoss: order.stopLoss,
            takeProfit: order.takeProfit,
            isPartial: false,
            reason: `Limit triggered at candle ${candle.timestamp}`,
          });
        });

        triggeredEvents.push(`Limit order ${order.id} filled at $${fillPrice}`);
      }
    }

    // 2. Check open positions for Stop-Loss or Take-Profit
    const refreshed = this.getPortfolio();
    const pos = refreshed.positions.find((p) => p.symbol === cleanSymbol);
    if (pos) {
      if (pos.stopLoss !== null && candle.low <= pos.stopLoss) {
        const syntheticCandle: Candle = { ...candle, close: pos.stopLoss };
        this.closePosition(pos.id, `Simulated stop-loss triggered at $${pos.stopLoss}`, syntheticCandle);
        triggeredEvents.push(`Stop-loss triggered on ${cleanSymbol} at $${pos.stopLoss}`);
      } else if (pos.takeProfit !== null && candle.high >= pos.takeProfit) {
        const syntheticCandle: Candle = { ...candle, close: pos.takeProfit };
        this.closePosition(pos.id, `Simulated take-profit triggered at $${pos.takeProfit}`, syntheticCandle);
        triggeredEvents.push(`Take-profit triggered on ${cleanSymbol} at $${pos.takeProfit}`);
      }
    }

    return { triggeredEvents };
  }

  public updateAccountConfig(config: Partial<PaperAccountConfig>): PaperPortfolioSnapshot {
    const now = new Date().toISOString();
    const current = this.getPortfolio().config;
    const nextFee = config.feeBps !== undefined ? Math.max(0, Math.min(500, config.feeBps)) : current.feeBps;
    const nextSlip = config.slippageBps !== undefined ? Math.max(0, Math.min(500, config.slippageBps)) : current.slippageBps;

    this.db.run(`UPDATE paper_accounts SET fee_bps = ?, slippage_bps = ?, updated_at = ? WHERE id = ?`, [
      nextFee,
      nextSlip,
      now,
      DEFAULT_ACCOUNT_ID,
    ]);
    return this.getPortfolio();
  }

  public updateRiskLimits(limits: Partial<RiskLimits>): RiskLimits {
    const current = this.db.getApplicationSettings().riskLimits;
    const updated: RiskLimits = {
      maxPositionSizePct: Math.max(1, Math.min(100, limits.maxPositionSizePct ?? current.maxPositionSizePct)),
      maxInstrumentExposurePct: Math.max(1, Math.min(100, limits.maxInstrumentExposurePct ?? current.maxInstrumentExposurePct)),
      maxOpenPositions: Math.max(1, Math.min(50, Math.floor(limits.maxOpenPositions ?? current.maxOpenPositions))),
      maxOrderValue: Math.max(100, Math.min(10_000_000, limits.maxOrderValue ?? current.maxOrderValue)),
      maxDailyLoss: Math.max(50, Math.min(10_000_000, limits.maxDailyLoss ?? current.maxDailyLoss)),
      maxQuantity: Math.max(1, Math.min(10_000_000, limits.maxQuantity ?? current.maxQuantity)),
      cooldownSeconds: Math.max(0, Math.min(3600, Math.floor(limits.cooldownSeconds ?? current.cooldownSeconds))),
    };
    this.db.setSetting('riskLimits', updated);
    return updated;
  }

  public resetAccount(initialBalance?: number): PaperPortfolioSnapshot {
    const now = new Date().toISOString();
    const current = this.getPortfolio();
    const nextBalance = Math.max(1000, Math.min(10_000_000, initialBalance ?? current.initialBalance));

    this.db.transaction(() => {
      this.db.run('DELETE FROM paper_positions WHERE account_id = ?', [DEFAULT_ACCOUNT_ID]);
      this.db.run(
        `UPDATE paper_orders SET status = 'cancelled', updated_at = ? WHERE account_id = ? AND status IN ('pending', 'partially_filled')`,
        [now, DEFAULT_ACCOUNT_ID]
      );
      this.db.run(
        `UPDATE paper_accounts SET initial_balance = ?, cash_balance = ?, realized_pnl = 0, total_fees_paid = 0, updated_at = ? WHERE id = ?`,
        [nextBalance, nextBalance, now, DEFAULT_ACCOUNT_ID]
      );
      this.recordEvent({
        accountId: DEFAULT_ACCOUNT_ID,
        orderId: null,
        positionId: null,
        eventType: 'ACCOUNT_RESET',
        symbol: null,
        side: null,
        quantity: null,
        price: nextBalance,
        fee: 0,
        realizedPnl: 0,
        details: `Simulated paper trading account reset to $${nextBalance.toFixed(2)}.`,
      });
    });

    return this.getPortfolio();
  }
}
