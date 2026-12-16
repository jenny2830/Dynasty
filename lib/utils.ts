import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs))
}

/**
 * Format a dollar amount with comma separators and currency symbol.
 * Handles null/undefined gracefully.
 * formatCurrency(12345.67) → "$12,345.67"
 */
export function formatCurrency(
  amount: number | null | undefined,
  currency = 'CAD',
  decimals = 2,
): string {
  if (amount == null) return '$0.00'
  return new Intl.NumberFormat('en-CA', {
    style: 'currency',
    currency,
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(amount)
}

/** Format an amount using a property's stored currency. */
export function formatPropertyCurrency(
  amount: number | null | undefined,
  currency = 'CAD',
): string {
  return formatCurrency(amount, currency)
}

/**
 * Format a plain number with comma separators.
 * formatNumber(1234567) → "1,234,567"
 */
export function formatNumber(
  value: number | null | undefined,
  decimals = 0,
): string {
  if (value == null) return '0'
  return new Intl.NumberFormat('en-CA', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value)
}

const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const YEAR_MONTH_RE = /^(\d{4})-(\d{2})$/

/**
 * Parse a calendar date in the local timezone.
 * `new Date('YYYY-MM-DD')` is UTC midnight, which is the previous evening
 * in the Americas and formats one day early.
 */
export function parseDateOnly(value: string | Date): Date {
  if (value instanceof Date) return new Date(value.getTime())
  const trimmed = value.trim()
  const dateOnly = DATE_ONLY_RE.exec(trimmed)
  if (dateOnly) {
    return new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]))
  }
  const yearMonth = YEAR_MONTH_RE.exec(trimmed)
  if (yearMonth) {
    return new Date(Number(yearMonth[1]), Number(yearMonth[2]) - 1, 1)
  }
  return new Date(trimmed)
}

/** Local calendar date as YYYY-MM-DD. `toISOString()` is the UTC date. */
export function localDateISO(date = new Date()): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function formatDate(date: string | Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(parseDateOnly(date))
}

/**
 * Format a percentage value.
 * formatPercent(4.2) → "4.2%"
 */
export function formatPercent(value: number | null | undefined, decimals = 1): string {
  if (value == null) return '0%'
  return `${(value).toFixed(decimals)}%`
}

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^\w-]+/g, '')
}
