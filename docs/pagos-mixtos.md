# Pagos mixtos · Solaluminios · 16/12/2026

## Operación

- **Contado – mixto / Redeban**: distribuye el total en hasta diez renglones.
  Sirve también para un solo cobro por Redeban o dos transferencias a cuentas
  distintas. Si se usa saldo a favor, se indica aparte al convertir la
  cotización y se distribuye solo el resto.
- **Abono y Cartera**: al convertir se puede pulsar «Registrar abono de hoy»
  o dejar el cobro para después. En la orden, «Agregar abono» permite
  indicar fecha, observación y varios medios juntos. Registrar únicamente
  el dinero nuevo. Cada renglón se ve y corrige por separado en el historial.
- **Transferencia**: seleccionar la cuenta receptora en cada renglón.
  Nequi, Caja Social Solualuminos, Caja Social Aduvidrios, Bancolombia
  Aduvidrios y Bancolombia Diana Muñoz. Validar estos nombres con el cliente.
  La opción anterior Banco Caja Social se desactiva sin cambiar el historial.
- **Redeban** registra el importe recibido por datáfono. No requiere banco,
  no efectúa cobros al datáfono ni concilia automáticamente con Redeban.

Ejemplo: una orden a crédito de $1.000.000 recibe $150.000 en efectivo,
$200.000 por Caja Social Aduvidrios y $250.000 por Redeban. Se guarda una
vez y quedan $400.000. Otro día se registran $300.000 por Bancolombia
Diana Muñoz y $100.000 por Nequi. La orden queda pagada.

## Integración

Migración 20261216230000_mixed_payments: amplía PaymentMethod y PaymentMedium,
agrega cuatro cuentas y desactiva la genérica. No reclasificar pagos viejos.
Generar Prisma Client y aplicar la migración antes de iniciar la nueva API.
Probar en desarrollo con una orden de cada modalidad, editar una cuenta
y comprobar fecha, saldo e historial. Actualizar la PWA y los manuales
antes de la entrega. No incluye cambios en los reintegros de devoluciones.

La conversión acepta paymentParts (MIXED, PARTIAL, CREDIT). El endpoint de
abonos admite el primer pago como antes y hasta nueve additionalParts.
Cada parte tiene medium, amount en pesos como texto y transferEntityId
solo para TRANSFER. Se mantiene CASH_TRANSFER para integraciones antiguas.
La operación se guarda en una transacción con una fila SalesOrderPayment
por medio y un evento de auditoría por fila. Para informes sumar cada
importe por fecha, medio y cuenta, nunca el total de la orden por cada fila.
