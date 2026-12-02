import { getSupabase } from '@/shared/lib/supabase'
import { parseReferencePriceRows, type ReferencePriceRow } from '../domain/referencePriceTable'

/** Reference prices the owner maintains (readable by any signed-in person; the admin email, the origin, the check status and any held proposal are not exposed). */
export async function getReferencePrices(): Promise<ReferencePriceRow[]> {
  const { data, error } = await getSupabase()
    .from('subscription_reference_prices')
    .select('service_id, plan, currency, monthly_amount, yearly_amount, source_url, checked_on, tax_included')
  if (error) throw error
  return parseReferencePriceRows(data)
}
