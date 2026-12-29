import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
  UnauthorizedException,
} from '@nestjs/common';
import type { Response } from 'express';
import { CostAccess, Roles } from '../auth/auth.metadata.js';
import type { AuthenticatedRequest } from '../auth/auth.types.js';
import {
  ApprovePriceDto,
  AvailabilityQueryDto,
  ConfirmOrderDto,
  ApproveDiscountDto,
  ConvertQuoteDto,
  CustomerBillingDataDto,
  CustomerQueryDto,
  DiscountRequestDto,
  InvoiceDto,
  ListQueryDto,
  OrderListQueryDto,
  PriceRequestDto,
  CancelOrderDto,
  SplitPaymentsDto,
  ResolveDiscountDto,
  SalePriceQueryDto,
  SaveCustomerDto,
  SaveQuoteDto,
  SetBillingDto,
  UpdatePaymentStatusDto,
  AddOrderPaymentDto,
  EditOrderPaymentDto,
} from './dto/sales.dto.js';
import { OrderPaymentsService } from './order-payments.service.js';
import { CustomersService } from './customers.service.js';
import { PricesService } from './prices.service.js';
import { QuotesService } from './quotes.service.js';
import { QuoteRequestsService } from './quote-requests.service.js';
import { QuoteConversionService } from './quote-conversion.service.js';
import { OrdersService } from './orders.service.js';
import { OrdersReportService } from './orders-report.service.js';
import { SalesDocumentsService } from './sales-documents.service.js';
import { UntrackedDeliveryService } from './untracked-delivery.service.js';

function sessionUser(request: AuthenticatedRequest) {
  if (!request.user) throw new UnauthorizedException();
  return request.user;
}

const asciiName = (name: string) => name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9 ._-]/g, '_');

function pdfResponse(response: Response, document: { filename: string; pdf: Buffer }) {
  response.set({
    'Content-Type': 'application/pdf',
    // Plain letters for old programs; the real name (ñ, accents) in filename*.
    'Content-Disposition': `attachment; filename="${asciiName(document.filename)}"; filename*=UTF-8''${encodeURIComponent(document.filename).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`,
    'Cache-Control': 'no-store',
  });
  return new StreamableFile(document.pdf);
}

// Commercial documents: ADMIN and SALES only (SALES limited to its own
// documents inside the service). Availability by provenance is also open to
// the warehouse (no prices).
@Controller()
export class SalesController {
  constructor(
    private readonly customers: CustomersService,
    private readonly prices: PricesService,
    private readonly quotes: QuotesService,
    private readonly requests: QuoteRequestsService,
    private readonly conversion: QuoteConversionService,
    private readonly orders: OrdersService,
    private readonly reports: OrdersReportService,
    private readonly documents: SalesDocumentsService,
    private readonly payments: OrderPaymentsService,
    private readonly untracked: UntrackedDeliveryService,
  ) {}

  @Roles('ADMIN', 'SALES', 'ACCESSORIES')
  @Get('customers')
  listCustomers(@Query() query: CustomerQueryDto) {
    return this.customers.listCustomers(query);
  }

  @Roles('ADMIN', 'SALES', 'ACCESSORIES')
  @Post('customers')
  createCustomer(@Body() dto: SaveCustomerDto, @Req() request: AuthenticatedRequest) {
    return this.customers.createCustomer(dto, sessionUser(request));
  }

  @Roles('ADMIN', 'SALES', 'ACCESSORIES')
  @Patch('customers/:id')
  updateCustomer(@Param('id') id: string, @Body() dto: SaveCustomerDto) {
    return this.customers.updateCustomer(id, dto);
  }

  // Only NIT / ID and e-mail (what an invoice needs); other fields unchanged.
  @Roles('ADMIN', 'SALES', 'ACCESSORIES')
  @Patch('customers/:id/billing-data')
  updateCustomerBillingData(@Param('id') id: string, @Body() dto: CustomerBillingDataDto) {
    return this.customers.updateCustomerBillingData(id, dto);
  }

  // Saldo a favor of the customer (from sales returns), usable as a payment.
  @Roles('ADMIN', 'SALES', 'ACCESSORIES')
  @Get('customers/:id/credit')
  customerCredit(@Param('id') id: string) {
    return this.customers.customerCreditOf(id);
  }

  @Roles('ADMIN', 'SALES', 'WAREHOUSE', 'ACCESSORIES')
  @Get('sales/availability')
  availability(@Query() query: AvailabilityQueryDto, @Req() request: AuthenticatedRequest) {
    return this.prices.availability(query, sessionUser(request));
  }

  // Enabled sale price only (no cost, purchase or profit).
  @Roles('ADMIN', 'SALES', 'ACCESSORIES')
  @Get('sales/price')
  salePrice(@Query() query: SalePriceQueryDto) {
    return this.prices.salePrice(query);
  }


  @Roles('ADMIN', 'SALES', 'ACCESSORIES')
  @Get('quotes')
  listQuotes(@Query() query: ListQueryDto, @Req() request: AuthenticatedRequest) {
    return this.quotes.listQuotes(query, sessionUser(request));
  }

  @Roles('ADMIN', 'SALES', 'ACCESSORIES')
  @Get('quotes/:id')
  getQuote(@Param('id') id: string, @Req() request: AuthenticatedRequest) {
    return this.quotes.getQuote(id, sessionUser(request));
  }

  @Roles('ADMIN', 'SALES', 'ACCESSORIES')
  @Get('quotes/:id/pdf')
  async quotePdf(@Param('id') id: string, @Req() request: AuthenticatedRequest, @Res({ passthrough: true }) response: Response) {
    return pdfResponse(response, await this.documents.quotePdf(id, sessionUser(request)));
  }

  @Roles('ADMIN', 'SALES', 'ACCESSORIES')
  @Post('quotes')
  createQuote(@Body() dto: SaveQuoteDto, @Req() request: AuthenticatedRequest) {
    return this.quotes.createQuote(dto, sessionUser(request));
  }

  @Roles('ADMIN', 'SALES', 'ACCESSORIES')
  @Patch('quotes/:id')
  updateQuote(@Param('id') id: string, @Body() dto: SaveQuoteDto, @Req() request: AuthenticatedRequest) {
    return this.quotes.updateQuote(id, dto, sessionUser(request));
  }

  @Roles('ADMIN', 'SALES', 'ACCESSORIES')
  @Post('quotes/:id/cancel')
  @HttpCode(HttpStatus.OK)
  cancelQuote(@Param('id') id: string, @Req() request: AuthenticatedRequest) {
    return this.quotes.cancelQuote(id, sessionUser(request));
  }

  @Roles('ADMIN', 'SALES', 'ACCESSORIES')
  @Post('quotes/:id/convert')
  @HttpCode(HttpStatus.OK)
  convertQuote(@Param('id') id: string, @Body() dto: ConvertQuoteDto, @Req() request: AuthenticatedRequest) {
    return this.conversion.convertQuote(id, dto, sessionUser(request));
  }

  // Global discount above the seller's limit: request to an administrator the
  // seller chooses, answered by that administrator only.
  @Roles('ADMIN', 'SALES', 'ACCESSORIES')
  @Get('sales/discount-approvers')
  discountApprovers() {
    return this.requests.discountApprovers();
  }

  // Accessory counter sales: the generic customer «Mostrador» (created once).
  @Roles('ADMIN', 'SALES', 'ACCESSORIES')
  @Get('sales/counter-customer')
  counterCustomer(@Req() request: AuthenticatedRequest) {
    return this.customers.counterCustomer(sessionUser(request));
  }

  // Manual prices: only administrators with access to costs authorise them.
  @Roles('ADMIN', 'SALES', 'ACCESSORIES')
  @Get('sales/price-approvers')
  priceApprovers() {
    return this.requests.priceApprovers();
  }

  // Answers to the session user's requests it has not seen (menu notice).
  @Roles('ADMIN', 'SALES', 'ACCESSORIES')
  @Get('sales/request-updates')
  requestUpdates(@Req() request: AuthenticatedRequest) {
    return this.requests.requestUpdates(sessionUser(request));
  }

  @Roles('ADMIN', 'SALES', 'ACCESSORIES')
  @Post('quotes/:id/request-updates/seen')
  @HttpCode(HttpStatus.OK)
  markRequestUpdatesSeen(@Param('id') id: string, @Req() request: AuthenticatedRequest) {
    return this.requests.markRequestUpdatesSeen(id, sessionUser(request));
  }

  @Roles('ADMIN', 'SALES', 'ACCESSORIES')
  @Post('quotes/:id/discount-requests')
  @HttpCode(HttpStatus.OK)
  requestDiscount(@Param('id') id: string, @Body() dto: DiscountRequestDto, @Req() request: AuthenticatedRequest) {
    return this.requests.requestDiscount(id, dto, sessionUser(request));
  }

  @Roles('ADMIN')
  @Post('quotes/:id/discount-requests/:requestId/approve')
  @HttpCode(HttpStatus.OK)
  approveDiscount(@Param('id') id: string, @Param('requestId') requestId: string, @Body() dto: ApproveDiscountDto, @Req() request: AuthenticatedRequest) {
    return this.requests.resolveDiscount(id, requestId, 'APPROVED', undefined, sessionUser(request), dto.quoteUpdatedAt);
  }

  @Roles('ADMIN')
  @Post('quotes/:id/discount-requests/:requestId/reject')
  @HttpCode(HttpStatus.OK)
  rejectDiscount(@Param('id') id: string, @Param('requestId') requestId: string, @Body() dto: ResolveDiscountDto, @Req() request: AuthenticatedRequest) {
    return this.requests.resolveDiscount(id, requestId, 'REJECTED', dto.resolution, sessionUser(request));
  }

  @Roles('ADMIN', 'SALES', 'ACCESSORIES')
  @Post('quotes/:id/discount-requests/:requestId/cancel')
  @HttpCode(HttpStatus.OK)
  cancelDiscountRequest(@Param('id') id: string, @Param('requestId') requestId: string, @Req() request: AuthenticatedRequest) {
    return this.requests.cancelDiscountRequest(id, requestId, sessionUser(request));
  }

  // Manual prices: always possible on a line, authorised by the administrator
  // the seller chooses (who may correct them) before printing or converting.
  @Roles('ADMIN', 'SALES', 'ACCESSORIES')
  @Post('quotes/:id/price-requests')
  @HttpCode(HttpStatus.OK)
  requestPrice(@Param('id') id: string, @Body() dto: PriceRequestDto, @Req() request: AuthenticatedRequest) {
    return this.requests.requestPrice(id, dto, sessionUser(request));
  }

  @Roles('ADMIN')
  @CostAccess()
  @Post('quotes/:id/price-requests/:requestId/approve')
  @HttpCode(HttpStatus.OK)
  approvePrice(@Param('id') id: string, @Param('requestId') requestId: string, @Body() dto: ApprovePriceDto, @Req() request: AuthenticatedRequest) {
    return this.requests.resolvePrice(id, requestId, 'APPROVED', dto, sessionUser(request));
  }

  @Roles('ADMIN')
  @CostAccess()
  @Post('quotes/:id/price-requests/:requestId/reject')
  @HttpCode(HttpStatus.OK)
  rejectPrice(@Param('id') id: string, @Param('requestId') requestId: string, @Body() dto: ResolveDiscountDto, @Req() request: AuthenticatedRequest) {
    return this.requests.resolvePrice(id, requestId, 'REJECTED', { resolution: dto.resolution }, sessionUser(request));
  }

  @Roles('ADMIN', 'SALES', 'ACCESSORIES')
  @Post('quotes/:id/price-requests/:requestId/cancel')
  @HttpCode(HttpStatus.OK)
  cancelPriceRequest(@Param('id') id: string, @Param('requestId') requestId: string, @Req() request: AuthenticatedRequest) {
    return this.requests.cancelDiscountRequest(id, requestId, sessionUser(request), 'MANUAL_PRICE');
  }

  // BILLING: only the orders sent to billing.
  @Roles('ADMIN', 'SALES', 'BILLING', 'ACCESSORIES')
  @Get('sales-orders')
  listOrders(@Query() query: OrderListQueryDto, @Req() request: AuthenticatedRequest) {
    return this.orders.listOrders(query, sessionUser(request));
  }

  // Sales per seller for commissions (declared before sales-orders/:id).
  @Roles('ADMIN')
  @Get('sales-orders/summary')
  ordersSummary(@Query() query: OrderListQueryDto) {
    return this.reports.ordersSummary(query);
  }

  // Excel of the filtered orders for commissions (declared before :id).
  @Roles('ADMIN')
  @Get('sales-orders/export')
  async exportOrders(@Query() query: OrderListQueryDto, @Req() request: AuthenticatedRequest, @Res({ passthrough: true }) response: Response) {
    const { filename, file } = await this.reports.exportOrders(query, sessionUser(request));
    response.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${filename.replace(/[^A-Za-z0-9._-]/g, '_')}"`,
      'Cache-Control': 'no-store',
    });
    return new StreamableFile(file);
  }

  @Roles('ADMIN', 'SALES', 'BILLING', 'ACCESSORIES')
  @Get('sales-orders/:id')
  getOrder(@Param('id') id: string, @Req() request: AuthenticatedRequest) {
    return this.orders.getOrder(id, sessionUser(request));
  }

  @Roles('ADMIN', 'SALES', 'BILLING', 'ACCESSORIES')
  @Get('sales-orders/:id/pdf')
  async orderPdf(@Param('id') id: string, @Req() request: AuthenticatedRequest, @Res({ passthrough: true }) response: Response) {
    return pdfResponse(response, await this.documents.orderPdf(id, sessionUser(request)));
  }

  // The warehouse user of the delivery task (or ADMIN) marks the lines sold
  // without inventory as delivered.
  @Roles('ADMIN', 'WAREHOUSE')
  @Post('sales-orders/:id/untracked-delivery')
  @HttpCode(HttpStatus.OK)
  deliverUntracked(@Param('id') id: string, @Req() request: AuthenticatedRequest) {
    return this.untracked.deliver(id, sessionUser(request));
  }

  @Roles('ADMIN', 'SALES', 'ACCESSORIES')
  @Post('sales-orders/:id/confirm')
  @HttpCode(HttpStatus.OK)
  confirmOrder(@Param('id') id: string, @Body() dto: ConfirmOrderDto, @Req() request: AuthenticatedRequest) {
    return this.orders.confirmOrder(id, dto, sessionUser(request));
  }

  @Roles('ADMIN', 'SALES', 'ACCESSORIES')
  @Patch('sales-orders/:id/payment-status')
  setPaymentStatus(@Param('id') id: string, @Body() dto: UpdatePaymentStatusDto, @Req() request: AuthenticatedRequest) {
    return this.orders.setPaymentStatus(id, dto.status, sessionUser(request));
  }

  // Where a transfer can be received (Nequi, Banco Caja Social…), for the
  // payment forms.
  @Roles('ADMIN', 'SALES', 'ACCESSORIES')
  @Get('transfer-entities')
  transferEntities() {
    return this.orders.transferEntities();
  }

  // Abonos of an abono / cartera order: who already records its payment
  // state (the owner seller or ADMIN). Billing, warehouse and accessories
  // only read orders; they do not record money.
  @Roles('ADMIN', 'SALES', 'ACCESSORIES')
  @Post('sales-orders/:id/payments')
  addPayment(@Param('id') id: string, @Body() dto: AddOrderPaymentDto, @Req() request: AuthenticatedRequest) {
    return this.payments.add(id, dto, sessionUser(request));
  }

  // «Corregir reparto»: how a contado payment was split between methods, all
  // at once and keeping its total (same roles).
  @Roles('ADMIN', 'SALES', 'ACCESSORIES')
  @Post('sales-orders/:id/payments/split')
  @HttpCode(HttpStatus.OK)
  splitAtSale(@Param('id') id: string, @Body() dto: SplitPaymentsDto, @Req() request: AuthenticatedRequest) {
    return this.payments.splitAtSale(id, dto, sessionUser(request));
  }

  // Correction of a payment already recorded (same roles).
  @Roles('ADMIN', 'SALES', 'ACCESSORIES')
  @Patch('sales-orders/:id/payments/:paymentId')
  editPayment(
    @Param('id') id: string,
    @Param('paymentId') paymentId: string,
    @Body() dto: EditOrderPaymentDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.payments.edit(id, paymentId, dto, sessionUser(request));
  }

  // The seller (own orders) or ADMIN marks whether the order needs an invoice.
  @Roles('ADMIN', 'SALES', 'ACCESSORIES')
  @Patch('sales-orders/:id/billing')
  setBilling(@Param('id') id: string, @Body() dto: SetBillingDto, @Req() request: AuthenticatedRequest) {
    return this.orders.setBilling(id, dto.required, sessionUser(request));
  }

  // The billing user (or ADMIN) records the invoice made in the other software.
  @Roles('ADMIN', 'BILLING')
  @Post('sales-orders/:id/invoice')
  @HttpCode(HttpStatus.OK)
  recordInvoice(@Param('id') id: string, @Body() dto: InvoiceDto, @Req() request: AuthenticatedRequest) {
    return this.orders.recordInvoice(id, dto.invoiceNumber, sessionUser(request));
  }

  @Roles('ADMIN', 'SALES', 'ACCESSORIES')
  @Post('sales-orders/:id/cancel')
  @HttpCode(HttpStatus.OK)
  cancelOrder(@Param('id') id: string, @Body() dto: CancelOrderDto, @Req() request: AuthenticatedRequest) {
    return this.orders.cancelOrder(id, dto, sessionUser(request));
  }
}
