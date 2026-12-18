/**
 * One VAT calculation for every selling price.
 *
 * `amount` is the price as entered on screen: gross when `priceIncludesVat`
 * is true (company setting "Selling prices include VAT"), net otherwise.
 * Rates are percentages (15 = 15%). Results are rounded to halalas (2 dp).
 * Used by trip estimates, the trip finance card, invoices and PDF output so
 * they can never disagree about the VAT basis.
 */
export interface VatSplit {
  /** Revenue excluding VAT (invoice subtotal). */
  net: number;
  /** VAT amount. */
  vat: number;
  /** Total including VAT (invoice total). */
  total: number;
  vatRate: number;
  priceIncludesVat: boolean;
}

export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function splitVat(amount: number, vatRate: number, priceIncludesVat: boolean): VatSplit {
  const safeAmount = Number.isFinite(amount) ? amount : 0;
  const safeRate = Number.isFinite(vatRate) ? vatRate : 0;
  if (priceIncludesVat) {
    const net = roundMoney(safeAmount / (1 + safeRate / 100));
    return {
      net,
      vat: roundMoney(safeAmount - net),
      total: roundMoney(safeAmount),
      vatRate: safeRate,
      priceIncludesVat: true,
    };
  }
  const net = roundMoney(safeAmount);
  const vat = roundMoney(net * safeRate / 100);
  return {
    net,
    vat,
    total: roundMoney(net + vat),
    vatRate: safeRate,
    priceIncludesVat: false,
  };
}
