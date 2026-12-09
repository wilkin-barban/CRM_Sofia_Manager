-- Only loaded by the disposable service-backed test runner, after seed.sql.
-- These references point to the local test logins created by the canonical seed.
INSERT INTO public.clientes (id, usuario_id, nome, telefone) VALUES
  ('e2050001-3333-4333-8333-000000000001', 'c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3', 'Cliente de teste A', '5541988888888'),
  ('e2050001-3333-4333-8333-000000000002', 'd5d5d5d5-d5d5-d5d5-d5d5-d5d5d5d5d5d5', 'Cliente de teste B', '5541999998888');

INSERT INTO public.produtos (id, nome, preco_centavos, ativo, controlar_estoque, quantidade_estoque) VALUES
  ('e2050002-3333-4333-8333-000000000001', 'Item de teste A', 1270, true, true, 10),
  ('e2050002-3333-4333-8333-000000000002', 'Item de teste B', 2385, true, true, 15);
