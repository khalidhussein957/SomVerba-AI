export {cn} from '@somverba/ui/utils';

/** HTTP responses expose safe error messages; unknown thrown values use a fallback. */
export function errorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) {
    return err.message
  }
  return fallback
}
