import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { existsSync, statSync, readFileSync, readdirSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { generateMetadata } from '@/app/layout'
import {
  DEFAULT_BUSINESS_PROFILE,
  resolveBusinessProfileSync,
  getBusinessProfile,
  BUSINESS_PROFILE_CONFIG_KEYS,
} from '@/lib/config/business-profile'

vi.mock('@/lib/config/sistema', () => ({
  obterConfiguracaoSistema: vi.fn(async () => null),
}))

describe('brand assets resolution and URL compatibility harness', () => {
  const originalEnv = { ...process.env }
  const webPublicDir = resolve(__dirname, '../../apps/web/public')

  beforeEach(() => {
    vi.clearAllMocks()
    process.env = { ...originalEnv }
  })

  afterEach(() => {
    process.env = { ...originalEnv }
  })

  it('resolves default layout metadata assets exclusively to verified modern brand paths', async () => {
    const metadata = await generateMetadata()

    // OpenGraph image assertions
    const ogImages = (metadata.openGraph as { images?: Array<{ url: string | URL }> })?.images
    expect(ogImages).toBeDefined()
    expect(ogImages!.length).toBeGreaterThan(0)
    const primaryOgUrl = String(ogImages![0].url)
    expect(primaryOgUrl).toBe('/banners/banner-og-dark-1200x630.png')
    expect(primaryOgUrl).not.toContain('brasa')
    expect(primaryOgUrl).not.toContain('docx')

    // Twitter image assertions
    const twitterImages = (metadata.twitter as { images?: string[] })?.images
    expect(twitterImages).toBeDefined()
    expect(twitterImages![0]).toBe('/banners/banner-og-dark-1200x630.png')

    // Icon assertions
    const icons = metadata.icons as {
      icon?: Array<{ url: string }>
      shortcut?: string
      apple?: string
    }
    expect(icons.shortcut).toBe('/favicon.ico')
    expect(icons.apple).toBe('/apple-touch-icon.png')
    const iconUrls = (icons.icon ?? []).map((i) => i.url)
    expect(iconUrls).toContain('/favicon.ico')
    expect(iconUrls).toContain('/icon.png')

    // Ensure none of the icon URLs reference legacy assets
    for (const url of iconUrls) {
      expect(url).not.toContain('brasa')
      expect(url).not.toContain('docx')
    }
  })

  it('guarantees all resolved layout asset paths point to readable non-empty files in public', () => {
    const resolvedAssetUrls = [
      '/banners/banner-og-dark-1200x630.png',
      '/favicon.ico',
      '/icon.png',
      '/apple-touch-icon.png',
      '/favicon-16x16.png',
      '/favicon-32x32.png',
    ]

    for (const assetUrl of resolvedAssetUrls) {
      const diskPath = join(webPublicDir, assetUrl.replace(/^\//, ''))
      expect(existsSync(diskPath), `Expected file to exist: ${diskPath}`).toBe(true)

      const stats = statSync(diskPath)
      expect(stats.isFile()).toBe(true)
      expect(stats.size).toBeGreaterThan(100) // All assets must be non-empty valid files
    }
  })

  it('preserves clean brand name fallback without injecting legacy company names', () => {
    delete process.env[BUSINESS_PROFILE_CONFIG_KEYS.name]
    delete process.env[BUSINESS_PROFILE_CONFIG_KEYS.shortName]

    const profile = resolveBusinessProfileSync()
    expect(profile.name).toBe(DEFAULT_BUSINESS_PROFILE.name)
    expect(profile.shortName).toBe(DEFAULT_BUSINESS_PROFILE.shortName)
    expect(profile.name).not.toMatch(/brasa|sabor/i)
  })

  it('resolves dynamic business profile environment overrides while preserving safe asset URLs', async () => {
    process.env[BUSINESS_PROFILE_CONFIG_KEYS.name] = 'Custom Gastro Bar'
    process.env[BUSINESS_PROFILE_CONFIG_KEYS.shortName] = 'Gastro Bar'

    const profile = await getBusinessProfile()
    expect(profile.name).toBe('Custom Gastro Bar')
    expect(profile.shortName).toBe('Gastro Bar')

    const metadata = await generateMetadata()
    expect(metadata.title).toEqual({
      default: 'Custom Gastro Bar | Atendimento Inteligente',
      template: '%s | CRM Sofia Manager',
    })

    // Assets remain deterministic regardless of dynamic text changes
    const ogImages = (metadata.openGraph as { images?: Array<{ url: string | URL }> })?.images
    expect(String(ogImages![0].url)).toBe('/banners/banner-og-dark-1200x630.png')
  })

  it('preserves the shipped product images without restoring retired combo images', () => {
    const mediaDir = join(webPublicDir, 'cardapio')
    const filenames = readdirSync(mediaDir)
    const images = filenames.filter((name) => /^produto_.+[.]png$/.test(name))
    expect(images).toContain('produto_alcatra_1.png')
    expect(images).toContain('produto_alcatra_2.png')
    expect(filenames.some((name) => /^combo_/i.test(name))).toBe(false)
    for (const name of images) {
      const bytes = readFileSync(join(mediaDir, name))
      const header = bytes.subarray(0, 8).toString('hex')
      // Some legacy files use the .png path but have a JPEG payload.
      expect(header, name).toMatch(/^(89504e470d0a1a0a$|ffd8ff)/)
    }
  })
})
