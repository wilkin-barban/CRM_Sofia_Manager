import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  user: null as { id: string } | null,
  perfil: null as { funcao: string; ativo: boolean } | null,
  clienteDonoId: null as string | null,
  carrinhoClienteId: null as string | null,
  obterOuCriarCarrinhoAtivo: vi.fn(),
  obterCarrinhoPorId: vi.fn(),
  adicionarItemAoCarrinho: vi.fn(),
  removerItemDoCarrinho: vi.fn(),
  atualizarQuantidadeItemCarrinho: vi.fn(),
  limparCarrinho: vi.fn(),
  converterCarrinhoEmPedido: vi.fn(),
}))

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

vi.mock('@/lib/carrinho/service', () => ({
  obterOuCriarCarrinhoAtivo: mocks.obterOuCriarCarrinhoAtivo,
  obterCarrinhoPorId: mocks.obterCarrinhoPorId,
  adicionarItemAoCarrinho: mocks.adicionarItemAoCarrinho,
  removerItemDoCarrinho: mocks.removerItemDoCarrinho,
  atualizarQuantidadeItemCarrinho: mocks.atualizarQuantidadeItemCarrinho,
  limparCarrinho: mocks.limparCarrinho,
  converterCarrinhoEmPedido: mocks.converterCarrinhoEmPedido,
}))

function query(result: () => unknown) {
  const chain: Record<string, unknown> = {}
  chain.select = vi.fn(() => chain)
  chain.eq = vi.fn(() => chain)
  chain.single = vi.fn(async () => result())
  chain.maybeSingle = vi.fn(async () => result())
  return chain
}

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: {
      getUser: vi.fn(async () => ({
        data: { user: mocks.user },
        error: mocks.user ? null : new Error('sem sessão'),
      })),
    },
    from: vi.fn((table: string) =>
      table === 'perfis'
        ? query(() => ({ data: mocks.perfil, error: mocks.perfil ? null : new Error('sem perfil') }))
        : query(() => ({
            data: mocks.clienteDonoId ? { id: mocks.clienteDonoId } : null,
            error: null,
          })),
    ),
  })),
}))

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: vi.fn(() => ({
    from: vi.fn(() =>
      query(() => ({
        data: mocks.carrinhoClienteId ? { cliente_id: mocks.carrinhoClienteId } : null,
        error: null,
      })),
    ),
  })),
}))

import {
  actionAdicionarItemAoCarrinho,
  actionConverterCarrinhoEmPedido,
  actionLimparCarrinho,
  actionObterCarrinhoAtivo,
  actionObterCarrinhoPorId,
} from '@/app/actions/carrinho'

describe('autorização das actions de carrinho', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.user = null
    mocks.perfil = null
    mocks.clienteDonoId = null
    mocks.carrinhoClienteId = null
    mocks.obterOuCriarCarrinhoAtivo.mockResolvedValue({ success: true })
    mocks.obterCarrinhoPorId.mockResolvedValue({ success: true })
    mocks.adicionarItemAoCarrinho.mockResolvedValue({ success: true })
    mocks.limparCarrinho.mockResolvedValue({ success: true })
    mocks.converterCarrinhoEmPedido.mockResolvedValue({ success: true })
  })

  it('nega chamador sem sessão sem tocar no serviço', async () => {
    await expect(actionObterCarrinhoAtivo('cliente-1')).resolves.toEqual({
      success: false,
      error: 'ACESSO_NEGADO',
    })
    expect(mocks.obterOuCriarCarrinhoAtivo).not.toHaveBeenCalled()
  })

  it('nega cliente tentando acessar o carrinho de outro cliente', async () => {
    mocks.user = { id: 'user-cliente' }
    mocks.perfil = { funcao: 'cliente', ativo: true }
    mocks.clienteDonoId = null

    await expect(
      actionAdicionarItemAoCarrinho({ clienteId: 'cliente-alheio', produtoId: 'produto-1' }),
    ).resolves.toEqual({ success: false, error: 'ACESSO_NEGADO' })
    expect(mocks.adicionarItemAoCarrinho).not.toHaveBeenCalled()
  })

  it('permite o próprio cliente dono do carrinho', async () => {
    mocks.user = { id: 'user-cliente' }
    mocks.perfil = { funcao: 'cliente', ativo: true }
    mocks.clienteDonoId = 'cliente-1'

    await expect(actionLimparCarrinho('cliente-1')).resolves.toEqual({ success: true })
    expect(mocks.limparCarrinho).toHaveBeenCalledWith({ clienteId: 'cliente-1' })
  })

  it.each(['admin', 'supervisor', 'vendedor'])(
    'permite operador ativo %s em nome do cliente',
    async (funcao) => {
      mocks.user = { id: 'user-operador' }
      mocks.perfil = { funcao, ativo: true }

      await expect(actionObterCarrinhoAtivo('cliente-1')).resolves.toEqual({ success: true })
      expect(mocks.obterOuCriarCarrinhoAtivo).toHaveBeenCalledWith('cliente-1')
    },
  )

  it('nega operador inativo', async () => {
    mocks.user = { id: 'user-operador' }
    mocks.perfil = { funcao: 'vendedor', ativo: false }

    await expect(actionObterCarrinhoAtivo('cliente-1')).resolves.toEqual({
      success: false,
      error: 'ACESSO_NEGADO',
    })
    expect(mocks.obterOuCriarCarrinhoAtivo).not.toHaveBeenCalled()
  })

  it('resolve o dono pelo carrinhoId antes de converter em pedido', async () => {
    mocks.user = { id: 'user-cliente' }
    mocks.perfil = { funcao: 'cliente', ativo: true }
    mocks.carrinhoClienteId = 'cliente-alheio'
    mocks.clienteDonoId = null

    await expect(
      actionConverterCarrinhoEmPedido({ carrinhoId: 'carrinho-1' }),
    ).resolves.toEqual({ success: false, error: 'ACESSO_NEGADO' })
    expect(mocks.converterCarrinhoEmPedido).not.toHaveBeenCalled()
  })

  it('nega carrinho inexistente ao buscar por id', async () => {
    mocks.user = { id: 'user-operador' }
    mocks.perfil = { funcao: 'admin', ativo: true }
    mocks.carrinhoClienteId = null

    await expect(actionObterCarrinhoPorId('carrinho-x')).resolves.toEqual({
      success: false,
      error: 'ACESSO_NEGADO',
    })
    expect(mocks.obterCarrinhoPorId).not.toHaveBeenCalled()
  })
})
