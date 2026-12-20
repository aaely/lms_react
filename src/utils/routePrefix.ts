/**
 * The part of a route id that names the route: its first 6 characters, trimmed
 * and upper-cased — except routes whose 7th character tells two distinct routes
 * apart (ARM320A and ARM320F, and every ARC and ARD route), which keep 7.
 *
 * Mirrors route_prefix in mgo_backend (src/helpers.rs); change both together.
 */
const SEVEN_CHAR_ROUTES = ['ARM320', 'ARC', 'ARD', 'ARM225', 'ARM725', 'ARM530', 'ARM540']

export const routePrefix = (route: string | undefined): string => {
    const r = (route ?? '').trim().toUpperCase()
    const length = SEVEN_CHAR_ROUTES.some(p => r.startsWith(p)) ? 7 : 6
    return r.slice(0, length)
}

/** Whether two route ids are the same route. */
export const sameRoute = (a: string | undefined, b: string | undefined): boolean => {
    const pa = routePrefix(a)
    return pa !== '' && pa === routePrefix(b)
}
