import type {
  OrderSide,
  OrderType,
  PaperAccountConfig,
  PaperPosition,
  RiskCheckItem,
  RiskLimits,
  RiskValidationResult,
} from '../../shared/types.ts';

export interface OrderValidationInput {
  symbol: string;
  side: OrderSide;
  orderType: OrderType;
  quantity: number;
  limitPrice: number | null;
  stopLoss: number | null;
  takeProfit: number | null;
  referencePrice: number | null;
  dataStaleForMarketOrder: boolean;
  cashBalance: number;
  totalEquity: number;
  dailyRealizedPnl: number;
  openPositions: PaperPosition[];
  lastOrderCreatedAt: string | null;
  riskLimits: RiskLimits;
  accountConfig: PaperAccountConfig;
}

/**
 * Independent server-side Risk Validation Service.
 * Runs identically for manual and AI-generated paper orders.
 * Gemini can never override or bypass these checks.
 */
export function validatePaperOrderRisk(input: OrderValidationInput): RiskValidationResult {
  const checks: RiskCheckItem[] = [];
  const {
    symbol,
    side,
    orderType,
    quantity,
    limitPrice,
    stopLoss,
    takeProfit,
    referencePrice,
    dataStaleForMarketOrder,
    cashBalance,
    totalEquity,
    dailyRealizedPnl,
    openPositions,
    lastOrderCreatedAt,
    riskLimits,
    accountConfig,
  } = input;

  // 1. Quantity validity & max quantity limit
  const qtyFinite = Number.isFinite(quantity) && quantity > 0;
  checks.push({
    rule: 'quantity_positive',
    passed: qtyFinite,
    message: qtyFinite ? `Quantity ${quantity} is valid.` : 'Order quantity must be a positive finite number.',
  });

  const withinMaxQty = qtyFinite && quantity <= riskLimits.maxQuantity;
  checks.push({
    rule: 'max_quantity',
    passed: withinMaxQty,
    message: withinMaxQty
      ? `Quantity ${quantity} is within max allowed (${riskLimits.maxQuantity}).`
      : `Quantity ${quantity} exceeds maximum allowed quantity (${riskLimits.maxQuantity}).`,
  });

  // 2. Price availability & freshness check
  const effectivePrice = orderType === 'limit' ? limitPrice : referencePrice;
  const priceAvailable = effectivePrice !== null && Number.isFinite(effectivePrice) && effectivePrice > 0;

  if (orderType === 'market') {
    const marketDataOk = !dataStaleForMarketOrder && priceAvailable;
    checks.push({
      rule: 'market_reference_price',
      passed: marketDataOk,
      message: marketDataOk
        ? `Reference price $${referencePrice!.toFixed(4)} available for simulated market fill.`
        : 'Cannot execute market order: current reference candle price is missing or market data is unavailable.',
    });
  } else {
    const limitValid = limitPrice !== null && Number.isFinite(limitPrice) && limitPrice > 0;
    checks.push({
      rule: 'limit_price_valid',
      passed: limitValid,
      message: limitValid
        ? `Limit price $${limitPrice!.toFixed(4)} is valid.`
        : 'Limit orders require a strictly positive limit price.',
    });
  }

  const refForCalc = priceAvailable ? effectivePrice! : 0;
  const slippagePerUnit =
    orderType === 'market' ? refForCalc * (accountConfig.slippageBps / 10000) : 0;
  const execPrice = side === 'buy' ? refForCalc + slippagePerUnit : Math.max(0, refForCalc - slippagePerUnit);
  const estimatedOrderValue = Number((execPrice * (qtyFinite ? quantity : 0)).toFixed(4));
  const estimatedFee = Number((estimatedOrderValue * (accountConfig.feeBps / 10000)).toFixed(4));
  const estimatedSlippage = Number((slippagePerUnit * (qtyFinite ? quantity : 0)).toFixed(4));

  // 3. Stop-loss and take-profit logical relationship check
  if (stopLoss !== null || takeProfit !== null) {
    let slTpOk = true;
    const issues: string[] = [];

    if (stopLoss !== null && (!Number.isFinite(stopLoss) || stopLoss <= 0)) {
      slTpOk = false;
      issues.push('Stop-loss must be a positive number.');
    }
    if (takeProfit !== null && (!Number.isFinite(takeProfit) || takeProfit <= 0)) {
      slTpOk = false;
      issues.push('Take-profit must be a positive number.');
    }

    if (slTpOk && priceAvailable) {
      if (side === 'buy') {
        if (stopLoss !== null && stopLoss >= execPrice) {
          slTpOk = false;
          issues.push(`Buy stop-loss (${stopLoss}) must be below entry price (${execPrice.toFixed(4)}).`);
        }
        if (takeProfit !== null && takeProfit <= execPrice) {
          slTpOk = false;
          issues.push(`Buy take-profit (${takeProfit}) must be above entry price (${execPrice.toFixed(4)}).`);
        }
      } else {
        if (stopLoss !== null && stopLoss <= execPrice) {
          slTpOk = false;
          issues.push(`Sell stop-loss (${stopLoss}) must be above entry price (${execPrice.toFixed(4)}).`);
        }
        if (takeProfit !== null && takeProfit >= execPrice) {
          slTpOk = false;
          issues.push(`Sell take-profit (${takeProfit}) must be below entry price (${execPrice.toFixed(4)}).`);
        }
      }
      if (stopLoss !== null && takeProfit !== null && side === 'buy' && stopLoss >= takeProfit) {
        slTpOk = false;
        issues.push('Stop-loss must be strictly below take-profit for a long entry.');
      }
    }

    checks.push({
      rule: 'stop_loss_take_profit_relationship',
      passed: slTpOk,
      message: slTpOk
        ? 'Stop-loss and take-profit levels have valid price relationships.'
        : issues.join(' '),
    });
  }

  // 4. Daily loss limit
  const dailyLossOk = dailyRealizedPnl > -Math.abs(riskLimits.maxDailyLoss);
  checks.push({
    rule: 'max_daily_loss',
    passed: dailyLossOk,
    message: dailyLossOk
      ? `Daily realized P&L ($${dailyRealizedPnl.toFixed(2)}) is within daily loss limit (-$${riskLimits.maxDailyLoss.toFixed(2)}).`
      : `Daily loss limit reached ($${dailyRealizedPnl.toFixed(2)} <= -$${riskLimits.maxDailyLoss.toFixed(2)}). New orders are blocked.`,
  });

  // 5. Cooldown between orders
  if (riskLimits.cooldownSeconds > 0 && lastOrderCreatedAt) {
    const elapsedSec = (Date.now() - Date.parse(lastOrderCreatedAt)) / 1000;
    const cooldownOk = elapsedSec >= riskLimits.cooldownSeconds;
    checks.push({
      rule: 'order_cooldown',
      passed: cooldownOk,
      message: cooldownOk
        ? `Order cooldown satisfied (${elapsedSec.toFixed(1)}s >= ${riskLimits.cooldownSeconds}s).`
        : `Order cooldown active. Wait ${(riskLimits.cooldownSeconds - elapsedSec).toFixed(1)}s before submitting another paper order.`,
    });
  }

  const existingPos = openPositions.find((p) => p.symbol === symbol);

  if (side === 'buy') {
    // 6. Max order value
    const orderValueOk = estimatedOrderValue <= riskLimits.maxOrderValue;
    checks.push({
      rule: 'max_order_value',
      passed: orderValueOk,
      message: orderValueOk
        ? `Order value ($${estimatedOrderValue.toFixed(2)}) is within max order limit ($${riskLimits.maxOrderValue.toFixed(2)}).`
        : `Order value ($${estimatedOrderValue.toFixed(2)}) exceeds maximum allowed order value ($${riskLimits.maxOrderValue.toFixed(2)}).`,
    });

    // 7. Available simulated cash balance
    const totalCost = estimatedOrderValue + estimatedFee;
    const fundsOk = totalCost <= cashBalance;
    checks.push({
      rule: 'available_balance',
      passed: fundsOk,
      message: fundsOk
        ? `Sufficient simulated cash ($${cashBalance.toFixed(2)} available vs $${totalCost.toFixed(2)} required).`
        : `Insufficient simulated cash balance ($${cashBalance.toFixed(2)} available, $${totalCost.toFixed(2)} required including fees).`,
    });

    // 8. Max open positions (only when opening a new symbol)
    if (!existingPos) {
      const openCountOk = openPositions.length < riskLimits.maxOpenPositions;
      checks.push({
        rule: 'max_open_positions',
        passed: openCountOk,
        message: openCountOk
          ? `Open positions (${openPositions.length}) below maximum (${riskLimits.maxOpenPositions}).`
          : `Maximum open positions limit reached (${openPositions.length}/${riskLimits.maxOpenPositions}).`,
      });
    }

    // 9. Max position size & exposure per instrument (% of equity)
    if (totalEquity > 0) {
      const newOrderPct = (estimatedOrderValue / totalEquity) * 100;
      const posSizeOk = newOrderPct <= riskLimits.maxPositionSizePct;
      checks.push({
        rule: 'max_position_size_pct',
        passed: posSizeOk,
        message: posSizeOk
          ? `Order size (${newOrderPct.toFixed(1)}% of equity) within max position size (${riskLimits.maxPositionSizePct}%).`
          : `Order size (${newOrderPct.toFixed(1)}% of equity) exceeds max position size limit (${riskLimits.maxPositionSizePct}%).`,
      });

      const currentExposure = existingPos ? existingPos.marketValue : 0;
      const projectedExposurePct = ((currentExposure + estimatedOrderValue) / totalEquity) * 100;
      const exposureOk = projectedExposurePct <= riskLimits.maxInstrumentExposurePct;
      checks.push({
        rule: 'max_instrument_exposure_pct',
        passed: exposureOk,
        message: exposureOk
          ? `Projected ${symbol} exposure (${projectedExposurePct.toFixed(1)}%) within limit (${riskLimits.maxInstrumentExposurePct}%).`
          : `Projected ${symbol} exposure (${projectedExposurePct.toFixed(1)}%) exceeds instrument limit (${riskLimits.maxInstrumentExposurePct}%).`,
      });
    }
  } else {
    // Sell orders in long-only educational simulator must have an existing position with sufficient quantity
    const hasPosition = Boolean(existingPos && existingPos.quantity >= quantity);
    checks.push({
      rule: 'position_quantity_available',
      passed: hasPosition,
      message: hasPosition
        ? `Sufficient open ${symbol} quantity (${existingPos!.quantity}) to sell ${quantity}.`
        : existingPos
        ? `Cannot sell ${quantity} ${symbol}: only ${existingPos.quantity} held in simulated portfolio (short selling is disabled in educational mode).`
        : `Cannot sell ${symbol}: no open simulated position exists.`,
    });
  }

  const firstFailure = checks.find((c) => !c.passed);

  return {
    approved: !firstFailure,
    rejectionReason: firstFailure ? firstFailure.message : null,
    checks,
    estimatedOrderValue,
    estimatedFee,
    estimatedSlippage,
  };
}
