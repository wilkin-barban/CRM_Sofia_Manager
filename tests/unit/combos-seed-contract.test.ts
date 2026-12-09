import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it, expect } from 'vitest'
import { COMBOS_OFICIAIS, obterCartaoCombo, obterCartoesCombosOficiais, gerarCatalogoTextoCompleto } from '@/lib/cardapio/cards'
import { formatarCardapioResumido } from '@/lib/cardapio/formatar'

describe('Contrato de catálogo sem combos estáticos', () => {
  it('does not advertise any of the four retired built-in combos', () => {
    expect(COMBOS_OFICIAIS).toEqual([])
    expect(obterCartoesCombosOficiais()).toEqual([])
    for (const id of [1, 2, 3, 4, 'Combo 1']) {
      expect(obterCartaoCombo(id)).toBeUndefined()
    }
  })

  it('shows a neutral fallback when no products were registered', () => {
    const fallback = gerarCatalogoTextoCompleto()
    expect(fallback).toBe(formatarCardapioResumido([]))
    expect(fallback).toContain('pergunte a um atendente')
    expect(fallback).not.toMatch(/R\$\s*\d|Combo \d/)
  })

  it('uses only supplied product data, including prices and images', () => {
    const catalog = formatarCardapioResumido([{
      id: 'product-test', nome: 'Produto cadastrado', preco_centavos: 2590,
      url_imagem: '/cardapio/produto_alcatra_1.png',
    }], 'https://catalog.example')
    expect(catalog).toContain('Produto cadastrado')
    expect(catalog).toContain('product:product-test')
    expect(catalog).toContain('R$ 25,90')
    expect(catalog).toContain('https://catalog.example/cardapio/produto_alcatra_1.png')
    expect(catalog).not.toMatch(/Combo [1-4]|Brasa & Sabor/)
  })

  it('does not reinsert sample products from the current standalone seed', () => {
    const sql = readFileSync(join(process.cwd(), 'supabase/seed.sql'), 'utf8')
      .replace(/^\s*--.*$/gm, '')
    expect(sql).not.toMatch(/\binsert\s+into\s+(?:public\.)?produtos\b/i)
  })
})
