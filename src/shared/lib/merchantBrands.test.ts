import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { MERCHANT_BRAND_IDS, matchMerchantBrand, merchantBrand } from './merchantBrands'

describe('matchMerchantBrand', () => {
  it.each([
    ['Uber', 'uber'],
    ['UBER *TRIP', 'uber'],
    ['Uber Eats', 'uber'],
    ['uber   eats - pedido', 'uber'],
    ['Rappi', 'rappi'],
    ['NETFLIX.COM', 'netflix'],
    ['Spotify Premium', 'spotify'],
    ['Disney+', 'disneyplus'],
    ['HBO Max', 'hbomax'],
    ['Amazon Prime Video', 'primevideo'],
    ['GOOGLE *YouTube Premium', 'youtube'],
    ['Google Play', 'google'],
    ['APPLE.COM/BILL', 'apple'],
    ['Steam', 'steam'],
    ['PlayStation Network', 'playstation'],
    ['Xbox Game Pass', 'xbox'],
    ['Shell Av. Libertador', 'shell'],
    ['Starbucks', 'starbucks'],
    ["McDonald's", 'mcdonalds'],
    ['Mc Donalds', 'mcdonalds'],
    ['Burger King', 'burgerking'],
    ['Airbnb', 'airbnb'],
    ['Booking.com', 'booking'],
    ['Cabify', 'cabify'],
    ['CABIFY *VIAJE', 'cabify'],
    ['DiDi', 'didi'],
    ['Didi Food', 'didi'],
    ['PedidosYa', 'pedidosya'],
    ['Pedidos Ya - pedido', 'pedidosya'],
    ['Mercado Libre', 'mercadolibre'],
    ['MERCADOLIBRE*COMPRA', 'mercadolibre'],
    ['MELI', 'mercadolibre'],
    ['Aerolíneas Argentinas', 'aerolineas'],
    ['Aerolineas Argentinas', 'aerolineas'],
    ['Merpago*aerolineasar', 'aerolineas'],
    ['YPF', 'ypf'],
    ['YPF Full', 'ypf'],
    ['YPF ServiClub', 'ypf'],
    ['Axion', 'axion'],
    ['Axion melipal tienda', 'axion'],
    ['AXION ENERGY', 'axion'],
    ['Despegar', 'despegar'],
    ['DESPEGAR.COM', 'despegar'],
    ['Flybondi', 'flybondi'],
    ['Fly Bondi', 'flybondi'],
  ])('recognizes %s', (text, brand) => {
    expect(matchMerchantBrand(text)).toBe(brand)
  })

  it('ignores case and accents', () => {
    expect(matchMerchantBrand('úBER')).toBe('uber')
    expect(matchMerchantBrand('sPoTiFy')).toBe('spotify')
    expect(matchMerchantBrand('Pagué Netflíx')).toBe('netflix')
  })

  it.each([
    'Uberlandia',
    'Superuber',
    'Rappidos',
    'Shellfish',
    'Max',
    'Regalo para Max',
    'Kiosco',
    'Amazon',
    'Mercado',
    'Supermercado Libre',
    'Mercado Pago',
    'MERPAGO*MERCADOPAGO',
    'Melina',
    'Didier',
    'Cabifyx',
    'Aerolineas',
    'Melipal tienda',
    'Despegaron',
    'Bondi',
    'Axiona',
  ])('does not match %s', (text) => {
    expect(matchMerchantBrand(text)).toBeNull()
  })

  it('returns null for empty input', () => {
    expect(matchMerchantBrand(null)).toBeNull()
    expect(matchMerchantBrand(undefined)).toBeNull()
    expect(matchMerchantBrand('')).toBeNull()
    expect(matchMerchantBrand('  *  ')).toBeNull()
  })

  it('has a logo file for every brand', () => {
    for (const id of MERCHANT_BRAND_IDS) {
      const { logo } = merchantBrand(id)
      const file = ['svg', 'png'].map((ext) => resolve(__dirname, `../../assets/brands/${logo}.${ext}`))
      expect(file.some((f) => existsSync(f)), `${id} -> ${logo}`).toBe(true)
    }
  })
})
