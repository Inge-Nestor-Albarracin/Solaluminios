import { useSession } from '../session/session-context'
import { useLoad } from './useLoad'

// Branch of the user's default location (not an accessories warehouse):
// sales confirm orders by branch (docs/bitacora.md#ordenes-y-reservas) and the
// seller's own branch is the default.
export function useMyBranch(): { id: string; name: string } | null {
  const { user } = useSession()
  const locationId = user?.defaultInventoryLocationId ?? null
  const locations = useLoad<{ id: string; type: string; branch: { id: string; name: string } }[]>(locationId ? '/locations/inventory-locations' : null)
  const mine = locations.data?.find((location) => location.id === locationId)
  return mine && mine.type !== 'ACCESSORY_WAREHOUSE' ? mine.branch : null
}
