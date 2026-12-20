import { useCallback, useMemo } from "react"
import { useAtom } from "jotai"
import { lowestDoh, routeDuns } from "../signals/signals"
import useInitParts, { routePartsKey } from "./useInitParts"

/**
 * The lowest days on hand among a route's parts, from the part routes loaded by
 * useInitParts. The route is matched on its first 6 characters, ignoring case
 * and surrounding spaces.
 *
 * `ready` is false until the part routes have loaded; `lookup` returns null for
 * a route with no part carrying a DOH, `display` the same as text ('' for none).
 */
const useRouteLowestDoh = () => {
    const [rduns] = useAtom(routeDuns)
    const [doh] = useAtom(lowestDoh)
    useInitParts()

    const dohMap = useMemo(() => new Map(Object.entries(doh)), [doh])

    const lookup = useCallback((routeId: string | undefined): number | null => {
        const parts: string[] = rduns.get(routePartsKey(routeId ?? '')) ?? []
        const values = parts
            .map(part => dohMap.get(part))
            .filter((d): d is number => d !== undefined && d !== null && !isNaN(d))
        return values.length > 0 ? Math.min(...values) : null
    }, [rduns, dohMap])

    const display = useCallback((routeId: string | undefined): string => {
        const value = lookup(routeId)
        return value !== null ? String(value) : ''
    }, [lookup])

    return { ready: rduns.size > 0, lookup, display }
}

export default useRouteLowestDoh
