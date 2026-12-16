import { describe, expect, it } from 'vitest';
import { nameKey, parseCustomerRows, taxIdBase } from './customer-import.js';

// Made-up data with the columns of the accounting software export.
const TITLES = [
  'No Fila  ', 'data#1  ', 'data#2  ', 'Tipo Identificación  ', 'Identificación  ', 'Ciudad Identificación  ', 'Primer Nombre ó Razon Social  ',
  'Segundo Nombre  ', 'Primer Apellido  ', 'Segundo Apellido  ', 'Tipo Tercero  ', 'Activo  ', 'Tipo Contribuyente  ', 'Clasi. Administrador Impuesto  ',
  'Tipo Dirección  ', 'Nombre Dirección  ', 'Dirección  ', 'Teléfonos   ', 'Email  ', 'Ciudad Dirección  ',
];
const row = (values: Partial<Record<'type' | 'id' | 'first' | 'second' | 'surname' | 'surname2' | 'kind' | 'active' | 'address' | 'phones' | 'email' | 'city', string>>) => [
  1, 100, 'x', values.type ?? 'NIT', values.id ?? '', 'Bogotá, D.C., Bogotá, D.C.', values.first ?? '', values.second ?? '', values.surname ?? '', values.surname2 ?? '',
  values.kind ?? 'Cliente', values.active ?? 'Si', 'Persona Jurídica', 'Normal', 'Empresa/Oficina', 'Principal', values.address ?? '', values.phones ?? '', values.email ?? '', values.city ?? '',
];

describe('customers from the accounting export', () => {
  it('reads companies and people, cleans placeholders and leaves out what is not a real customer', () => {
    const result = parseCustomerRows([
      TITLES,
      row({ type: 'CC', id: '222222222222', first: 'Consumidor', surname: 'Final' }),
      row({ id: '900123456', first: 'VIDRIOS DE PRUEBA SAS', address: 'CL 1 NO 2 3 ', phones: '1111111111', email: 'compras@vidrios.test', city: 'Bogotá, D.C., Bogotá, D.C.' }),
      row({ type: 'CC', id: '79 123 456', first: 'Ana', second: 'María', surname: 'Pérez', surname2: 'Gómez', phones: '3001234567', email: 'no-es-correo; ana@correo.test', city: 'Chía, Cundinamarca' }),
      row({ id: '900123456-7', first: 'OTRA CON EL MISMO NIT' }),
      row({ id: '800111222', first: 'PROVEEDOR SA', kind: 'Proveedor' }),
      row({ id: '800333444', first: 'SIN CORREO', email: 'pendiente' }),
    ]);
    expect(result.errors).toEqual([]);
    expect(result.rows).toEqual([
      { rowNumber: 3, name: 'VIDRIOS DE PRUEBA SAS', taxId: '900123456', phone: null, email: 'compras@vidrios.test', address: 'CL 1 NO 2 3, Bogotá', active: true },
      { rowNumber: 4, name: 'Ana María Pérez Gómez', taxId: '79123456', phone: '3001234567', email: 'ana@correo.test', address: 'Chía', active: true },
      { rowNumber: 7, name: 'SIN CORREO', taxId: '800333444', phone: null, email: null, address: null, active: true },
    ]);
    expect(result.skipped).toEqual([
      { rowNumber: 2, reason: 'Identificación genérica (consumidor final)' },
      { rowNumber: 5, reason: 'Identificación repetida en el archivo' },
      { rowNumber: 6, reason: 'No es cliente' },
    ]);
    expect(result.invalidEmails).toBe(1);
  });

  it('compares identifications and names like the application does', () => {
    expect(taxIdBase('900.123.456-7')).toBe('900123456');
    expect(taxIdBase('900123456')).toBe('900123456');
    expect(nameKey('Ana María  Pérez')).toBe(nameKey('ANA MARIA PEREZ'));
    expect(parseCustomerRows([['a', 'b']]).errors[0]).toMatch(/No se encontró la fila de títulos/);
  });
});
