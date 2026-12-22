import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../infrastructure/database/database.module.js';
import { OrderPaymentsService } from './order-payments.service.js';
import { ReservationsService } from './reservations.service.js';
import { UntrackedDeliveryService } from './untracked-delivery.service.js';
import { SalesController } from './sales.controller.js';
import { CustomersService } from './customers.service.js';
import { PricesService } from './prices.service.js';
import { QuotesService } from './quotes.service.js';
import { QuoteRequestsService } from './quote-requests.service.js';
import { QuoteConversionService } from './quote-conversion.service.js';
import { OrdersService } from './orders.service.js';
import { OrdersReportService } from './orders-report.service.js';
import { SalesDocumentsService } from './sales-documents.service.js';

// Sales: customers, quotes, orders and their reservations.
//
// Access: ADMIN sees every document; SALES only the documents it created.
// READ_ONLY, WAREHOUSE and CHINA_OPERATOR have no access to prices.
// Costs and profits are ADMIN only: SALES receives the sale price ENABLED by
// administration (built on one purchase line, see supply/sale-prices), and
// the cost fields of quote lines are removed from every response it gets.
// Quotes never reserve stock. Confirming an order reserves the full
// quantities of every line or nothing (shortages are reported and the order
// waits for supply); a partial delivery needs an explicit partial dispatch.
@Module({
  imports: [DatabaseModule],
  controllers: [SalesController],
  providers: [
    CustomersService,
    PricesService,
    QuotesService,
    QuoteRequestsService,
    QuoteConversionService,
    OrdersService,
    OrdersReportService,
    SalesDocumentsService,
    ReservationsService,
    OrderPaymentsService,
    UntrackedDeliveryService,
  ],
  exports: [OrdersService, ReservationsService],
})
export class SalesModule {}
