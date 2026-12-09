import QRCode from 'qrcode';

export interface ZatcaQrInput {
  sellerName: string;
  sellerVatNumber: string;
  timestamp: string;
  invoiceTotal: number;
  vatTotal: number;
}

export interface ZatcaXmlInput extends ZatcaQrInput {
  invoiceNumber: string;
  issueDate: string;
  sellerAddress?: string | null;
  customerName: string;
  currency?: string;
}

function tlvField(tag: number, value: string): Buffer {
  const bytes = Buffer.from(value, 'utf8');
  if (bytes.length > 255) throw new Error(`ZATCA TLV field ${tag} exceeds 255 bytes`);
  return Buffer.concat([Buffer.from([tag, bytes.length]), bytes]);
}

/** Build the base64 TLV payload required for a simplified ZATCA tax invoice QR. */
export function buildZatcaTlvBase64(input: ZatcaQrInput): string {
  return Buffer.concat([
    tlvField(1, input.sellerName),
    tlvField(2, input.sellerVatNumber),
    tlvField(3, input.timestamp),
    tlvField(4, input.invoiceTotal.toFixed(2)),
    tlvField(5, input.vatTotal.toFixed(2)),
  ]).toString('base64');
}

export async function generateZatcaQrDataUrl(input: ZatcaQrInput): Promise<string> {
  const payload = buildZatcaTlvBase64(input);
  return QRCode.toDataURL(payload, { errorCorrectionLevel: 'M', margin: 1 });
}

function xmlEscape(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

/** Generate UBL-style invoice XML suitable for the next Fatoora integration step. */
export function buildInvoiceXml(input: ZatcaXmlInput): string {
  const currency = input.currency || 'SAR';
  return `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"
         xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
         xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:ID>${xmlEscape(input.invoiceNumber)}</cbc:ID>
  <cbc:IssueDate>${xmlEscape(input.issueDate.slice(0, 10))}</cbc:IssueDate>
  <cbc:InvoiceTypeCode>381</cbc:InvoiceTypeCode>
  <cbc:DocumentCurrencyCode>${xmlEscape(currency)}</cbc:DocumentCurrencyCode>
  <cac:AccountingSupplierParty>
    <cac:Party>
      <cac:PartyName><cbc:Name>${xmlEscape(input.sellerName)}</cbc:Name></cac:PartyName>
      <cac:PartyTaxScheme><cbc:CompanyID>${xmlEscape(input.sellerVatNumber)}</cbc:CompanyID></cac:PartyTaxScheme>
      ${input.sellerAddress ? `<cac:PostalAddress><cbc:StreetName>${xmlEscape(input.sellerAddress)}</cbc:StreetName></cac:PostalAddress>` : ''}
    </cac:Party>
  </cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty>
    <cac:Party><cac:PartyName><cbc:Name>${xmlEscape(input.customerName)}</cbc:Name></cac:PartyName></cac:Party>
  </cac:AccountingCustomerParty>
  <cac:TaxTotal>
    <cbc:TaxAmount currencyID="${xmlEscape(currency)}">${input.vatTotal.toFixed(2)}</cbc:TaxAmount>
  </cac:TaxTotal>
  <cac:LegalMonetaryTotal>
    <cbc:TaxExclusiveAmount currencyID="${xmlEscape(currency)}">${(input.invoiceTotal - input.vatTotal).toFixed(2)}</cbc:TaxExclusiveAmount>
    <cbc:TaxInclusiveAmount currencyID="${xmlEscape(currency)}">${input.invoiceTotal.toFixed(2)}</cbc:TaxInclusiveAmount>
    <cbc:PayableAmount currencyID="${xmlEscape(currency)}">${input.invoiceTotal.toFixed(2)}</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>
</Invoice>`;
}
