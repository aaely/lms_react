import { useRef, useState } from 'react'
import { api } from './api'

/** /api/get_first_supplier — blank fields when the route has no part with a DOH. */
export interface FirstSupplier {
    supplier: string
    part:     string
    doh:      number | null
}

/** Routes whose First Supplier is fixed, regardless of DOH data. Keys are lowercase. */
const SUPPLIER_OVERRIDES: Record<string, string> = {
    arm101: 'GM SPRING HILL',
    arm811: 'GM ST CATHERINE',
    arm612: 'GM TONAWANDA',
}

const overrideFor = (route: string): string | undefined => {
    const r = route.toLowerCase()
    return Object.entries(SUPPLIER_OVERRIDES).find(([key]) => r.includes(key))?.[1]
}

/**
 * First Supplier for a load: the supplier of its route's lowest-DOH part,
 * except for routes in SUPPLIER_OVERRIDES, which always get a fixed supplier.
 *
 * `apply` writes the supplier into whichever form field the page uses. Call
 * `lookup(route)` when a load is picked — clear the field in the same update, so
 * a supplier from the previous load can't ride along when the new route has no
 * DOH data. An answer for a load the user has since moved off is dropped.
 */
const useFirstSupplier = (apply: (supplier: string) => void) => {
    const [source, setSource] = useState<FirstSupplier | null>(null)
    const req = useRef(0)
    const applyRef = useRef(apply)
    applyRef.current = apply

    const lookup = async (route: string) => {
        const id = ++req.current
        setSource(null)
        if (!route) return

        const override = overrideFor(route)
        if (override) {
            // Defer one tick so this lands after the caller's same-update clear.
            await Promise.resolve()
            if (id === req.current) applyRef.current(override)
            return // no source: the "Lowest DOH" note doesn't apply to fixed suppliers
        }

        try {
            const res = await api.get<FirstSupplier>('/api/get_first_supplier', { params: { route } })
            if (id !== req.current || !res.data?.supplier) return
            applyRef.current(res.data.supplier)
            setSource(res.data)
        } catch (error) {
            console.log(error)
        }
    }

    /**
     * Helper text naming the part the supplier came from — only while the field
     * still holds the looked-up value, since after a manual edit it would name
     * the wrong part.
     */
    const note = (current: string | undefined): string | undefined =>
        source && current === source.supplier
            ? `Lowest DOH: ${source.part}${source.doh != null ? ` (${source.doh.toFixed(1)})` : ''}`
            : undefined

    return { lookup, note }
}

export default useFirstSupplier
