import { parseConfirmAmount } from './confirmAmount'

describe('parseConfirmAmount', () => {
  it('accepts a positive amount with up to two decimals', () => {
    expect(parseConfirmAmount('70.000')).toEqual({ ok: true, cents: 70_000_00 })
    expect(parseConfirmAmount('1.234,56')).toEqual({ ok: true, cents: 1_234_56 })
    expect(parseConfirmAmount('0,01')).toEqual({ ok: true, cents: 1 })
  })

  it('refuses an empty amount, zero and more than two decimals', () => {
    expect(parseConfirmAmount('  ')).toMatchObject({ ok: false, message: 'Ingresá el monto de la cuota.' })
    expect(parseConfirmAmount('0')).toMatchObject({ ok: false, message: 'El monto tiene que ser mayor a cero.' })
    expect(parseConfirmAmount('10,555')).toMatchObject({ ok: false })
    expect(parseConfirmAmount('abc')).toMatchObject({ ok: false })
  })

  it('refuses an amount at or above the database bound', () => {
    expect(parseConfirmAmount('1000000000000')).toMatchObject({ ok: false, message: 'El monto es demasiado grande.' })
    expect(parseConfirmAmount('999999999999')).toMatchObject({ ok: true })
  })
})
