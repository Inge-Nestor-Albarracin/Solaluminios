ALTER TYPE "PaymentMethod" ADD VALUE 'MIXED';
ALTER TYPE "PaymentMedium" ADD VALUE 'REDEBAN';

-- A generic historical transfer cannot be assigned to either account.
UPDATE public.transfer_entities SET active = false WHERE id = 'BANCO_CAJA_SOCIAL';
INSERT INTO public.transfer_entities (id, name, "sortOrder") VALUES
  ('CAJA_SOCIAL_SOLUALUMINOS', 'Caja Social Solualuminos', 2),
  ('CAJA_SOCIAL_ADUVIDRIOS', 'Caja Social Aduvidrios', 3),
  ('BANCOLOMBIA_ADUVIDRIOS', 'Bancolombia Aduvidrios', 4),
  ('BANCOLOMBIA_DIANA_MUNOZ', 'Bancolombia Diana Muñoz', 5);
