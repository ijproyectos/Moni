import { MASK } from '@/shared/ui/AmountDisplay'

const AMOUNT = /(?:US)?\$\s?[\d.,]+/g

/** Replaces every money amount in a sentence with the mask. */
export function maskAmounts(text: string): string {
  return text.replace(AMOUNT, MASK)
}
