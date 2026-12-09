export interface EvolutionAdminConfig {
  apiUrl: string
  apiKey: string
  instanceName: string
}

type SavedEvolutionConfig = Record<'EVOLUTION_API_URL' | 'EVOLUTION_API_KEY' | 'EVOLUTION_INSTANCE_NAME', string | null>

export function resolveEvolutionAdminConfig(
  input: EvolutionAdminConfig,
  saved?: SavedEvolutionConfig,
): EvolutionAdminConfig {
  const apiUrl = typeof input.apiUrl === 'string' ? input.apiUrl.trim().replace(/\/+$/, '') : ''
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : ''
  const instanceName = typeof input.instanceName === 'string' ? input.instanceName.trim() : ''
  if (!apiUrl || !instanceName) throw new Error('Informe a URL da API e o nome da instância.')
  if (apiKey) return { apiUrl, apiKey, instanceName }

  // Never reuse a stored credential for an unsaved destination or a different instance.
  const savedUrl = saved?.EVOLUTION_API_URL?.trim().replace(/\/+$/, '')
  const savedKey = saved?.EVOLUTION_API_KEY?.trim()
  if (!savedKey || apiUrl !== savedUrl || instanceName !== saved?.EVOLUTION_INSTANCE_NAME?.trim()) {
    throw new Error('Use a URL e a instância salvas ou informe a chave da nova configuração.')
  }
  return { apiUrl, apiKey: savedKey, instanceName }
}

interface EvolutionResponse {
  base64?: string
  code?: string
  qrcode?: {
    base64?: string
    code?: string
  }
  instance?: {
    connected?: boolean
    state?: string
  }
}

function buildHeaders(apiKey: string, publicOrigin: string) {
  return {
    apikey: apiKey,
    'Content-Type': 'application/json',
    Origin: publicOrigin,
  }
}

function buildUrl(apiUrl: string, path: string) {
  return `${apiUrl.replace(/\/+$/, '')}${path}`
}

async function readEvolutionError(response: Response) {
  return 'Evolution API respondeu com HTTP ' + response.status + '.'
}

function extractQrCode(data: EvolutionResponse) {
  return data.base64 || data.qrcode?.base64 || data.code || data.qrcode?.code
}

export async function getEvolutionConnectionState(
  config: EvolutionAdminConfig,
  publicOrigin: string,
) {
  const response = await fetch(
    buildUrl(config.apiUrl, `/instance/connectionState/${encodeURIComponent(config.instanceName)}`),
    { method: 'GET', headers: buildHeaders(config.apiKey, publicOrigin), redirect: 'error', signal: AbortSignal.timeout(12_000) },
  )

  if (!response.ok) {
    throw new Error(await readEvolutionError(response))
  }

  const data = await response.json() as EvolutionResponse
  const state = data.instance?.state || 'unknown'

  return {
    connected: state === 'open' || data.instance?.connected === true,
    state,
    data,
  }
}

export async function getEvolutionQrCode(
  config: EvolutionAdminConfig,
  publicOrigin: string,
) {
  const headers = buildHeaders(config.apiKey, publicOrigin)
  let response = await fetch(
    buildUrl(config.apiUrl, `/instance/connect/${encodeURIComponent(config.instanceName)}`),
    { method: 'GET', headers, redirect: 'error', signal: AbortSignal.timeout(25_000) },
  )

  if (response.status === 404) {
    response = await fetch(buildUrl(config.apiUrl, '/instance/create'), {
      method: 'POST',
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(25_000),
      body: JSON.stringify({
        instanceName: config.instanceName,
        qrcode: true,
        integration: 'WHATSAPP-BAILEYS',
      }),
    })
  }

  if (!response.ok) {
    throw new Error(await readEvolutionError(response))
  }

  const data = await response.json() as EvolutionResponse
  const qrcode = extractQrCode(data)

  if (!qrcode) {
    throw new Error('Nenhum QR Code retornado pela Evolution API. A instância já pode estar conectada.')
  }

  return { qrcode }
}
