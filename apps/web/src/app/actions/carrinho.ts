'use server'

import { revalidatePath } from 'next/cache'
import {
  obterOuCriarCarrinhoAtivo,
  obterCarrinhoPorId,
  adicionarItemAoCarrinho,
  removerItemDoCarrinho,
  atualizarQuantidadeItemCarrinho,
  limparCarrinho,
  converterCarrinhoEmPedido,
  type CarrinhoResult,
} from '@/lib/carrinho/service'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'

const FUNCOES_OPERADOR = ['admin', 'supervisor', 'vendedor']
const ACESSO_NEGADO: CarrinhoResult = { success: false, error: 'ACESSO_NEGADO' }

/**
 * Autorização junto aos dados: o proxy apenas faz a verificação otimista de
 * rota, então cada action de carrinho confirma a sessão e exige que o
 * chamador seja um operador ativo ou o próprio cliente dono do carrinho.
 * Sem isso, qualquer chamador que conhecesse um clienteId poderia ler e
 * alterar o carrinho de outro cliente via service role.
 */
async function autorizarCarrinhoDoCliente(clienteId: string): Promise<boolean> {
  if (!clienteId) return false

  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) return false

  const { data: perfil } = await supabase
    .from('perfis')
    .select('funcao, ativo')
    .eq('id', user.id)
    .single()

  if (perfil?.ativo && FUNCOES_OPERADOR.includes(perfil.funcao)) {
    return true
  }

  const { data: cliente } = await supabase
    .from('clientes')
    .select('id')
    .eq('id', clienteId)
    .eq('usuario_id', user.id)
    .maybeSingle()

  return Boolean(cliente)
}

async function autorizarCarrinhoPorId(carrinhoId: string): Promise<boolean> {
  if (!carrinhoId) return false

  // Apenas o cliente_id é lido com service role, para decidir a autorização;
  // nenhum dado do carrinho é devolvido antes dessa verificação.
  const { data: carrinho } = await createAdminClient()
    .from('carrinhos')
    .select('cliente_id')
    .eq('id', carrinhoId)
    .maybeSingle()

  if (!carrinho?.cliente_id) return false
  return autorizarCarrinhoDoCliente(carrinho.cliente_id)
}

export async function actionObterCarrinhoAtivo(clienteId: string): Promise<CarrinhoResult> {
  if (!clienteId) return { success: false, error: 'ID do cliente é obrigatório' }
  if (!(await autorizarCarrinhoDoCliente(clienteId))) return ACESSO_NEGADO
  return await obterOuCriarCarrinhoAtivo(clienteId)
}

export async function actionObterCarrinhoPorId(carrinhoId: string): Promise<CarrinhoResult> {
  if (!carrinhoId) return { success: false, error: 'ID do carrinho é obrigatório' }
  if (!(await autorizarCarrinhoPorId(carrinhoId))) return ACESSO_NEGADO
  return await obterCarrinhoPorId(carrinhoId)
}

export async function actionAdicionarItemAoCarrinho(params: {
  clienteId: string
  produtoId: string
  quantidade?: number
  observacoes?: string | null
}): Promise<CarrinhoResult> {
  if (!(await autorizarCarrinhoDoCliente(params.clienteId))) return ACESSO_NEGADO
  const res = await adicionarItemAoCarrinho(params)
  if (res.success) {
    revalidatePath('/atendimento')
    revalidatePath('/cliente/pedidos')
  }
  return res
}

export async function actionRemoverItemDoCarrinho(params: {
  clienteId: string
  produtoId: string
}): Promise<CarrinhoResult> {
  if (!(await autorizarCarrinhoDoCliente(params.clienteId))) return ACESSO_NEGADO
  const res = await removerItemDoCarrinho(params)
  if (res.success) {
    revalidatePath('/atendimento')
    revalidatePath('/cliente/pedidos')
  }
  return res
}

export async function actionAtualizarQuantidadeItem(params: {
  clienteId: string
  produtoId: string
  quantidade: number
}): Promise<CarrinhoResult> {
  if (!(await autorizarCarrinhoDoCliente(params.clienteId))) return ACESSO_NEGADO
  const res = await atualizarQuantidadeItemCarrinho(params)
  if (res.success) {
    revalidatePath('/atendimento')
    revalidatePath('/cliente/pedidos')
  }
  return res
}

export async function actionLimparCarrinho(clienteId: string): Promise<CarrinhoResult> {
  if (!(await autorizarCarrinhoDoCliente(clienteId))) return ACESSO_NEGADO
  const res = await limparCarrinho({ clienteId })
  if (res.success) {
    revalidatePath('/atendimento')
    revalidatePath('/cliente/pedidos')
  }
  return res
}

export async function actionConverterCarrinhoEmPedido(params: {
  carrinhoId: string
  meioPagamento?: 'pix' | 'cartao_credito' | 'cartao_debito' | 'dinheiro'
  horarioRetirada?: string | null
}): Promise<CarrinhoResult> {
  if (!(await autorizarCarrinhoPorId(params.carrinhoId))) return ACESSO_NEGADO
  const res = await converterCarrinhoEmPedido(params)
  if (res.success) {
    revalidatePath('/atendimento')
    revalidatePath('/cliente/pedidos')
    revalidatePath('/admin/pedidos')
  }
  return res
}
