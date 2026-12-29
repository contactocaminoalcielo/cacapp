-- https://platform.claude.com/docs/en/about-claude/pricing
-- Las miniaturas y el esquema fijo de los pines están por debajo de 100 000 tokens.
-- Respetar cualquier tarifa ya configurada para la cuenta.
INSERT INTO public.costos_precios (proveedor, clave, concepto, usd, por, vigente_desde, nota)
SELECT 'ANTHROPIC', p.modelo, p.concepto, p.usd, 'MILLON', CURRENT_DATE, 'Orbit Studio · revisión visual de pines'
FROM (VALUES
  ('claude-haiku-5-5','ENTRADA',0.10), ('claude-haiku-5-5','SALIDA',0.50),
  ('claude-sonnet-5-6','ENTRADA',2.00), ('claude-sonnet-5-6','SALIDA',10.00)
) AS p(modelo,concepto,usd)
WHERE NOT EXISTS (SELECT FROM public.costos_precios c WHERE c.proveedor='ANTHROPIC'
  AND c.clave=p.modelo AND c.concepto=p.concepto AND c.vigente_desde<=CURRENT_DATE)
ON CONFLICT DO NOTHING;
